import * as cdk from 'aws-cdk-lib';
import * as apigwv2 from 'aws-cdk-lib/aws-apigatewayv2';
import * as integrations from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as authorizers from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as events from 'aws-cdk-lib/aws-events';
import * as eventsTargets from 'aws-cdk-lib/aws-events-targets';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as eventsources from 'aws-cdk-lib/aws-lambda-event-sources';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs';
import { Construct } from 'constructs';
import * as path from 'path';
import { ResourceNaming } from './naming';
import { BedrockProfile } from './bedrock-profile';

interface ApiStackProps extends cdk.StackProps {
  naming: ResourceNaming;
}

// Bedrock foundation model for extraction + explanation (NFR-1.2). Single
// provider, single configurable model id; env-overridable with a sensible
// default so a redeploy can switch models without a code change.
// Amazon Nova 2 Lite via the GLOBAL inference profile — the current mid-tier
// Nova: more capable than Nova Lite v1 at a similar price. The Nova family in
// eu-south-2 is only invocable through an inference profile (not on-demand); we
// use the GLOBAL profile (`global.*`) instead of the EU one (`eu.*`) so AWS can
// route the request to the least-loaded region in the whole partition, which
// reduces throttling under load. The on-demand foundation-model id
// (`amazon.nova-2-lite-v1:0`, no prefix) is NOT invocable here —
// InvokeModel returns a ValidationException — so it must stay a profile id.
const BEDROCK_MODEL_ID = process.env.BEDROCK_MODEL_ID ?? 'global.amazon.nova-2-lite-v1:0';

export class ApiStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: ApiStackProps) {
    super(scope, id, props);
    const { naming } = props;

    const tableNames = {
      users: naming.standard('users'),
      profiles: naming.standard('profiles'),
      batches: naming.standard('batches'),
      documents: naming.standard('documents'),
    };

    const userPoolId = ssm.StringParameter.valueForStringParameter(
      this,
      naming.ssm('user-pool-id')
    );
    const userPoolClientId = ssm.StringParameter.valueForStringParameter(
      this,
      naming.ssm('user-pool-client-id')
    );
    const userPoolArn = ssm.StringParameter.valueForStringParameter(
      this,
      naming.ssm('user-pool-arn')
    );

    const userPool = cognito.UserPool.fromUserPoolId(this, 'UserPool', userPoolId);
    const userPoolClient = cognito.UserPoolClient.fromUserPoolClientId(
      this,
      'WebClient',
      userPoolClientId
    );

    const table = (logicalId: string, name: string) =>
      dynamodb.Table.fromTableName(this, logicalId, name);
    const tables = {
      users: table('Users', tableNames.users),
      profiles: table('Profiles', tableNames.profiles),
      batches: table('Batches', tableNames.batches),
      documents: table('Documents', tableNames.documents),
    };

    // Private content bucket (created in the storage stack). Referenced by name,
    // matching the cross-stack pattern used for the tables above.
    const contentBucket = s3.Bucket.fromBucketName(
      this,
      'ContentBucket',
      naming.standard('content')
    );

    // ── SQS: async analysis pipeline (imports enqueue, worker consumes). ──────
    // DLQ retains poison messages after maxReceiveCount redrives (Req 3.7).
    const analysisDlq = new sqs.Queue(this, 'AnalysisDlq', {
      queueName: naming.standard('analysis-dlq'),
      retentionPeriod: cdk.Duration.days(14),
    });
    // Visibility timeout ≥ 6× the 120s worker timeout (720s) per AWS guidance (Req 3.7).
    const analysisQueue = new sqs.Queue(this, 'AnalysisQueue', {
      queueName: naming.standard('analysis'),
      visibilityTimeout: cdk.Duration.seconds(720),
      deadLetterQueue: { maxReceiveCount: 3, queue: analysisDlq },
    });

    // ── SSM SecureString: ONE parameter holding every user's private-repo token ──
    // Value is a JSON map { "<userSub>": "<token>", ... }. CloudFormation cannot
    // create SecureString parameters, so it is created once by hand (see
    // INSTALL.md) and only referenced here. Tokens are fine-grained, read-only,
    // single-repo PATs → low blast radius. Encrypted with the AWS-managed key
    // alias/aws/ssm, whose key policy already allows principals in this account
    // that can call SSM, so no explicit kms:* grant is needed.
    const profileTokensParamName = naming.ssm('profile-tokens');
    const profileTokensParamArn = cdk.Stack.of(this).formatArn({
      service: 'ssm',
      resource: 'parameter',
      resourceName: profileTokensParamName.replace(/^\//, ''),
    });

    // Remote MCP endpoint (ChatGPT and other cloud MCP clients). It signs in through the
    // Cognito Hosted UI, so it exists only when Google sign-in (and with it the Hosted UI
    // domain and the MCP app client, see auth-stack.ts) is configured.
    const remoteMcpEnabled = Boolean(
      this.node.tryGetContext('googleClientId') && this.node.tryGetContext('googleClientSecret')
    );
    const mcpClientId = remoteMcpEnabled
      ? ssm.StringParameter.valueForStringParameter(this, naming.ssm('mcp-client-id'))
      : undefined;

    const commonEnv = {
      COGNITO_USER_POOL_ID: userPoolId,
      // Comma-separated: the web app client plus, when enabled, the MCP client.
      COGNITO_CLIENT_ID: mcpClientId ? `${userPoolClientId},${mcpClientId}` : userPoolClientId,
      TABLE_USERS: tableNames.users,
      TABLE_PROFILES: tableNames.profiles,
      TABLE_BATCHES: tableNames.batches,
      TABLE_DOCUMENTS: tableNames.documents,
      ANALYSIS_QUEUE_URL: analysisQueue.queueUrl,
      PROFILE_TOKENS_PARAM: profileTokensParamName,
    };

    // ── HTTP API (API Gateway v2): cheaper and faster than REST, with a native JWT authorizer. ──
    const authorizer = new authorizers.HttpUserPoolAuthorizer('Authorizer', userPool, {
      userPoolClients: [
        userPoolClient,
        ...(mcpClientId
          ? [cognito.UserPoolClient.fromUserPoolClientId(this, 'McpClient', mcpClientId)]
          : []),
      ],
      identitySource: ['$request.header.Authorization'],
    });

    const httpApi = new apigwv2.HttpApi(this, 'Api', {
      apiName: naming.standard('api'),
      defaultAuthorizer: authorizer,
      corsPreflight: {
        allowOrigins: ['*'],
        allowMethods: [
          apigwv2.CorsHttpMethod.GET,
          apigwv2.CorsHttpMethod.POST,
          apigwv2.CorsHttpMethod.PUT,
          apigwv2.CorsHttpMethod.PATCH,
          apigwv2.CorsHttpMethod.DELETE,
          apigwv2.CorsHttpMethod.OPTIONS,
        ],
        allowHeaders: ['Content-Type', 'Authorization'],
      },
    });

    (httpApi.defaultStage!.node.defaultChild as apigwv2.CfnStage).defaultRouteSettings = {
      throttlingRateLimit: 50,
      throttlingBurstLimit: 100,
    };

    const fn = (
      name: string,
      handlerFile: string,
      extraEnv?: Record<string, string>,
      timeoutSeconds = 10
    ) =>
      new NodejsFunction(this, name, {
        functionName: naming.standard(name.toLowerCase().replace(/fn$/, '')),
        entry: path.join(__dirname, '../../../backend/src/handlers', handlerFile),
        handler: 'handler',
        runtime: lambda.Runtime.NODEJS_26_X,
        architecture: lambda.Architecture.ARM_64,
        tracing: lambda.Tracing.ACTIVE,
        environment: { ...commonEnv, ...extraEnv },
        // Node 26 already ships AWS SDK v3 → don't bundle it (smaller bundle, faster cold start).
        bundling: { externalModules: ['@aws-sdk/*'], minify: true },
        timeout: cdk.Duration.seconds(timeoutSeconds),
        memorySize: 256,
      });

    const integrationOf = new Map<lambda.IFunction, integrations.HttpLambdaIntegration>();
    const intFor = (f: lambda.IFunction) => {
      let int = integrationOf.get(f);
      if (!int) {
        int = new integrations.HttpLambdaIntegration(`Int${f.node.id}`, f, {
          payloadFormatVersion: apigwv2.PayloadFormatVersion.VERSION_1_0,
        });
        integrationOf.set(f, int);
      }
      return int;
    };
    const route = (methods: apigwv2.HttpMethod[], routePath: string, f: lambda.IFunction) =>
      httpApi.addRoutes({ path: routePath, methods, integration: intFor(f) });

    const M = apigwv2.HttpMethod;

    // ── Remote MCP endpoint + OAuth facade (mcp-server/src/remote.ts) ──
    // Public routes: the Lambda checks the bearer token itself so it can answer 401 with
    // the WWW-Authenticate challenge that starts the OAuth flow (the JWT authorizer cannot).
    // Every tool call is forwarded to this same API with the caller's token.
    if (mcpClientId) {
      const remoteMcpFn = new NodejsFunction(this, 'RemoteMcpFn', {
        functionName: naming.standard('remote-mcp'),
        entry: path.join(__dirname, '../../../mcp-server/src/remote.ts'),
        handler: 'handler',
        runtime: lambda.Runtime.NODEJS_26_X,
        architecture: lambda.Architecture.ARM_64,
        tracing: lambda.Tracing.ACTIVE,
        environment: {
          MCP_CLIENT_ID: mcpClientId,
          HOSTED_UI_DOMAIN: ssm.StringParameter.valueForStringParameter(
            this,
            naming.ssm('hosted-ui-domain')
          ),
        },
        bundling: { externalModules: ['@aws-sdk/*'], minify: true },
        timeout: cdk.Duration.seconds(29),
        memorySize: 512,
      });
      const publicRoute = (methods: apigwv2.HttpMethod[], routePath: string) =>
        httpApi.addRoutes({
          path: routePath,
          methods,
          integration: intFor(remoteMcpFn),
          authorizer: new apigwv2.HttpNoneAuthorizer(),
        });
      publicRoute([M.POST, M.GET, M.DELETE], '/mcp');
      publicRoute([M.GET], '/oauth/authorize');
      publicRoute([M.POST], '/oauth/register');
      publicRoute([M.GET], '/oauth/callback');
      publicRoute([M.POST], '/oauth/token');
      for (const doc of ['oauth-protected-resource', 'oauth-authorization-server']) {
        publicRoute([M.GET], `/.well-known/${doc}`);
        publicRoute([M.GET], `/.well-known/${doc}/mcp`);
      }
    }

    // Bedrock InvokeModel resources for the configured model, shared by every
    // Lambda that calls Bedrock (the analysis worker scores docs; the profile
    // handler drafts a profile from imported text). See the long note below for
    // why the GLOBAL profile needs a region wildcard.
    const isGlobalProfile = BEDROCK_MODEL_ID.startsWith('global.');
    const isEuProfile = /^eu\./.test(BEDROCK_MODEL_ID);
    const foundationModelId = BEDROCK_MODEL_ID.replace(/^(global\.|eu\.)/, '');
    let bedrockResources: string[];
    if (isGlobalProfile) {
      // GLOBAL profile routes across the ENTIRE partition and AWS can add
      // regions without notice → region wildcard `*` on both the
      // inference-profile ARN and the model-scoped foundation-model ARN. Still
      // scoped to this ONE model id and the AWS-owned namespace (empty `::`).
      bedrockResources = [
        `arn:aws:bedrock:*:${this.account}:inference-profile/${BEDROCK_MODEL_ID}`,
        `arn:aws:bedrock:*::foundation-model/${foundationModelId}`,
      ];
    } else if (isEuProfile) {
      // EU profile routes across the EU partition only (eu-south-1/2,
      // eu-west-1/2/3, eu-central-1/2, eu-north-1); a hardcoded list already
      // omitted eu-south-1 → AccessDenied, so grant the `eu-*` wildcard.
      bedrockResources = [
        `arn:aws:bedrock:${this.region}:${this.account}:inference-profile/${BEDROCK_MODEL_ID}`,
        `arn:aws:bedrock:eu-*::foundation-model/${foundationModelId}`,
      ];
    } else {
      // Plain on-demand model: only the single regional foundation-model ARN.
      bedrockResources = [`arn:aws:bedrock:${this.region}::foundation-model/${BEDROCK_MODEL_ID}`];
    }
    // Application inference profile: attributes Bedrock spend by tag (project/environment)
    // in Cost Explorer. The handlers invoke its ARN; the policy must also allow the profile itself.
    const bedrockProfile = new BedrockProfile(this, 'BedrockProfile', {
      profileName: naming.standard('bedrock'),
      systemProfileId: BEDROCK_MODEL_ID,
    });
    bedrockResources.push(bedrockProfile.arn);
    const bedrockInvokePolicy = () =>
      new iam.PolicyStatement({ actions: ['bedrock:InvokeModel'], resources: bedrockResources });

    // Allow Query on the GSIs (L2 grants only cover the base table).
    const grantQueryIndexes = (f: lambda.IFunction, tableName: string) =>
      f.addToRolePolicy(
        new iam.PolicyStatement({
          actions: ['dynamodb:Query'],
          resources: [`arn:aws:dynamodb:${this.region}:${this.account}:table/${tableName}/index/*`],
        })
      );

    // ── Profile ──────────────────────────────────────────────────────────────
    // Profile import (POST /profile/import) drafts a profile from fetched/pasted
    // text via one Bedrock call, so this handler needs BEDROCK_MODEL_ID in its
    // env (same model as the analysis worker) AND bedrock:InvokeModel below.
    const profileFn = fn('ProfileFn', 'profile.ts', {
      BEDROCK_MODEL_ID,
      BEDROCK_INFERENCE_PROFILE_ARN: bedrockProfile.arn,
    });
    tables.profiles.grantReadWriteData(profileFn);
    // Reads + writes the per-user token map (store/clear a private-repo token).
    profileFn.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['ssm:GetParameter', 'ssm:PutParameter'],
        resources: [profileTokensParamArn],
      })
    );
    // Profile import (POST /profile/import) drafts a profile from fetched/pasted
    // text via one Bedrock call, so this handler also needs InvokeModel.
    profileFn.addToRolePolicy(bedrockInvokePolicy());
    route([M.GET, M.PUT], '/profile', profileFn);
    route([M.POST], '/profile/import', profileFn);
    // Profile sync (POST /profile/sync) re-fetches the configured source file
    // LIVE and refreshes the stored profile; same handler, same perms.
    route([M.POST], '/profile/sync', profileFn);

    // ── Imports (deterministic: batch creation + enqueue analysis) ────────────
    const importsFn = fn('ImportsFn', 'imports.ts');
    tables.batches.grantReadWriteData(importsFn);
    tables.documents.grantReadWriteData(importsFn);
    grantQueryIndexes(importsFn, tableNames.batches); // GSI byOwner
    analysisQueue.grantSendMessages(importsFn);
    route([M.POST, M.GET], '/imports', importsFn);
    route([M.GET], '/imports/{batchId}', importsFn);

    // ── Documents (library + detail reads; reanalyze re-queues) ──────────────
    const documentsFn = fn('DocumentsFn', 'documents.ts');
    // Reads for library/detail; writes for reanalyze (reset doc to pending,
    // adjust COUNTS, create a single-document batch, enqueue SQS).
    tables.documents.grantReadWriteData(documentsFn);
    tables.batches.grantReadWriteData(documentsFn);
    analysisQueue.grantSendMessages(documentsFn);
    grantQueryIndexes(documentsFn, tableNames.documents); // GSIs byOwner + byOwnerState
    route([M.GET], '/documents', documentsFn);
    route([M.POST], '/documents/reanalyze-all', documentsFn);
    route([M.GET, M.PATCH, M.DELETE], '/documents/{documentId}', documentsFn);
    route([M.POST], '/documents/{documentId}/reanalyze', documentsFn);

    // ── Focus (learning goals + contextual recommendations) ──────────────────
    // Goals live in the users table (FOCUS#<sub>); one Bedrock call per created
    // or edited goal expands keywords, recommendations are deterministic.
    const focusFn = fn('FocusFn', 'focus.ts', {
      BEDROCK_MODEL_ID,
      BEDROCK_INFERENCE_PROFILE_ARN: bedrockProfile.arn,
    });
    tables.users.grantReadWriteData(focusFn);
    tables.documents.grantReadData(focusFn);
    grantQueryIndexes(focusFn, tableNames.documents); // GSI byOwner
    focusFn.addToRolePolicy(bedrockInvokePolicy());
    route([M.GET], '/focus', focusFn);
    route([M.POST], '/focus/goals', focusFn);
    route([M.PATCH, M.DELETE], '/focus/goals/{goalId}', focusFn);
    route([M.PUT], '/focus/active', focusFn);
    route([M.GET], '/focus/recommendations', focusFn);

    // ── Topics + reading plans (deterministic; only topic organizing uses Bedrock) ───────────────────
    // Merges and plans live in the users table (TOPICS#/PLANS#<sub>).
    // POST /topics/organize makes one Bedrock call, so it needs the model env + InvokeModel.
    // 25 s: grouping ~200 labels writes ~1,200 tokens; HTTP API cuts integrations at 30 s.
    const topicsFn = fn(
      'TopicsFn',
      'topics.ts',
      { BEDROCK_MODEL_ID, BEDROCK_INFERENCE_PROFILE_ARN: bedrockProfile.arn },
      25
    );
    topicsFn.addToRolePolicy(bedrockInvokePolicy());
    tables.users.grantReadWriteData(topicsFn);
    tables.documents.grantReadData(topicsFn);
    grantQueryIndexes(topicsFn, tableNames.documents); // GSI byOwner
    route([M.GET], '/topics', topicsFn);
    route([M.POST], '/topics/organize', topicsFn);
    route([M.PUT], '/topics/aliases', topicsFn);

    const plansFn = fn('PlansFn', 'plans.ts');
    tables.users.grantReadWriteData(plansFn);
    tables.documents.grantReadData(plansFn);
    grantQueryIndexes(plansFn, tableNames.documents); // GSI byOwner
    route([M.GET, M.POST], '/plans', plansFn);
    route([M.GET, M.DELETE], '/plans/{planId}', plansFn);
    route([M.POST], '/plans/{planId}/refresh', plansFn);
    route([M.PUT], '/plans/{planId}/progress', plansFn);

    // ── Markdown export (read-only, deterministic) ───────────────────────────
    const exportFn = fn('ExportFn', 'export.ts');
    tables.users.grantReadData(exportFn);
    tables.documents.grantReadData(exportFn);
    grantQueryIndexes(exportFn, tableNames.documents); // GSI byOwner
    route([M.GET], '/export/markdown', exportFn);

    // ── Analysis worker (SQS-triggered; the ONLY Bedrock/S3 component) ────────
    // Not built via the `fn` helper: it needs a 120s per-document budget
    // (Req 3.9), more memory, reserved concurrency, and no API route — it is
    // queue-triggered only.
    const analysisWorkerFn = new NodejsFunction(this, 'AnalysisWorkerFn', {
      functionName: naming.standard('analysis-worker'),
      entry: path.join(__dirname, '../../../backend/src/handlers', 'analysis-worker.ts'),
      handler: 'handler',
      runtime: lambda.Runtime.NODEJS_26_X,
      architecture: lambda.Architecture.ARM_64,
      tracing: lambda.Tracing.ACTIVE,
      // Node 26 already ships AWS SDK v3 → don't bundle it (same as `fn`).
      bundling: { externalModules: ['@aws-sdk/*'], minify: true },
      timeout: cdk.Duration.seconds(120), // Req 3.9 per-document budget
      memorySize: 1024,
      reservedConcurrentExecutions: 5, // bound Bedrock/host load (NFR-3)
      environment: {
        ...commonEnv,
        CONTENT_BUCKET: naming.standard('content'),
        BEDROCK_MODEL_ID,
        BEDROCK_INFERENCE_PROFILE_ARN: bedrockProfile.arn,
        EMBEDDINGS_ENABLED: 'false', // Tier B embeddings deferred (OD-2)
      },
    });

    // SQS trigger: small batches (1–5) with partial-batch-failure reporting so
    // the handler's `batchItemFailures` return redrives only failed records.
    analysisWorkerFn.addEventSource(
      new eventsources.SqsEventSource(analysisQueue, {
        batchSize: 5,
        reportBatchItemFailures: true,
      })
    );

    tables.documents.grantReadWriteData(analysisWorkerFn);
    tables.batches.grantReadWriteData(analysisWorkerFn);
    tables.profiles.grantReadData(analysisWorkerFn);
    contentBucket.grantReadWrite(analysisWorkerFn);
    // Worker reads the per-user token map to fetch a private profile source.
    analysisWorkerFn.addToRolePolicy(
      new iam.PolicyStatement({ actions: ['ssm:GetParameter'], resources: [profileTokensParamArn] })
    );
    grantQueryIndexes(analysisWorkerFn, tableNames.documents); // GSIs byOwner, byOwnerState

    // Bedrock invoke for the configured model (shared policy, computed above).
    analysisWorkerFn.addToRolePolicy(bedrockInvokePolicy());

    // ── Users (managed via Cognito; ADMIN only except /users/me) ──────────────
    const usersFn = fn('UsersFn', 'users.ts');
    usersFn.addToRolePolicy(
      new iam.PolicyStatement({
        actions: [
          'cognito-idp:AdminGetUser',
          'cognito-idp:ListUsers',
          'cognito-idp:AdminCreateUser',
          'cognito-idp:AdminUpdateUserAttributes',
          'cognito-idp:AdminEnableUser',
          'cognito-idp:AdminDisableUser',
          'cognito-idp:AdminDeleteUser',
        ],
        resources: [userPoolArn],
      })
    );
    route([M.GET, M.POST], '/users', usersFn);
    route([M.GET], '/users/me', usersFn);
    route([M.PUT, M.DELETE], '/users/{username}', usersFn);

    // ── Weekly email digest (EventBridge-scheduled, NOT an API route) ─────────
    // SES config: sender + region + app URL. Prod defaults wired here (per the
    // repo rule: custom config lives in IaC, not CLI, so a redeploy can't lose
    // it); overridable by env for forks. SES is in eu-west-1 (account is out of
    // the sandbox there and playingaws.com is a verified domain); it can differ
    // from this stack's region.
    const digestFrom = process.env.DIGEST_FROM ?? 'Read Worthy <no-reply@playingaws.com>';
    const digestSesRegion = process.env.DIGEST_SES_REGION ?? 'eu-west-1';
    const digestAppUrl = process.env.DIGEST_APP_URL ?? 'https://read.playingaws.com';

    const digestFn = new NodejsFunction(this, 'DigestFn', {
      functionName: naming.standard('digest'),
      entry: path.join(__dirname, '../../../backend/src/handlers', 'digest.ts'),
      handler: 'handler',
      runtime: lambda.Runtime.NODEJS_26_X,
      architecture: lambda.Architecture.ARM_64,
      tracing: lambda.Tracing.ACTIVE,
      bundling: { externalModules: ['@aws-sdk/*'], minify: true },
      // Scanning profiles + per-user queries + SES sends can take a while for
      // many recipients; give it room but keep it bounded.
      timeout: cdk.Duration.seconds(120),
      memorySize: 512,
      environment: {
        ...commonEnv,
        DIGEST_FROM: digestFrom,
        DIGEST_SES_REGION: digestSesRegion,
        DIGEST_APP_URL: digestAppUrl,
      },
    });
    tables.profiles.grantReadData(digestFn);
    tables.documents.grantReadData(digestFn);
    grantQueryIndexes(digestFn, tableNames.documents); // byOwnerState GSI
    // Anti-repetition counter: ADD digestSentCount on the docs a weekly email listed.
    digestFn.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['dynamodb:UpdateItem'],
        resources: [tables.documents.tableArn],
      })
    );
    // Resolve each user's email from Cognito by sub.
    digestFn.addToRolePolicy(
      new iam.PolicyStatement({ actions: ['cognito-idp:ListUsers'], resources: [userPoolArn] })
    );
    // Send via SES in the configured region. Scoped to the verified identity's
    // ARN rather than '*'. The identity ARN is built for the SES region.
    digestFn.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['ses:SendEmail'],
        resources: [`arn:aws:ses:${digestSesRegion}:${this.account}:identity/*`],
      })
    );

    // One rule per slot, each at its FIXED UTC hour (00 / 08 / 16). The handler
    // selects the users whose (digestDay, digestSlot) matches — so exactly 3
    // runs a day regardless of users or timezones. A user's timezone only
    // affects how these fixed slots are DISPLAYED, never when they fire. Hours
    // MUST match DIGEST_SLOT_HOUR in shared/src/constants.ts.
    const slotHours: Record<string, number> = { s0: 0, s8: 8, s16: 16 };
    for (const [slot, hour] of Object.entries(slotHours)) {
      new events.Rule(this, `DigestRule-${slot}`, {
        ruleName: naming.standard(`digest-${slot}`),
        schedule: events.Schedule.cron({ minute: '0', hour: String(hour) }),
        targets: [
          new eventsTargets.LambdaFunction(digestFn, {
            event: events.RuleTargetInput.fromObject({ slot }),
          }),
        ],
      });
    }

    // ── Deferred-import drainer (EventBridge-scheduled, NOT an API route) ─────
    // Once a day, re-imports the URLs the daily cap postponed (saved to each
    // owner's DEFERRED#<ownerId> queue), up to the new day's remaining quota,
    // and emails the user what it picked up. Reuses the same SES config as the
    // digest. Fires at 00:30 UTC — just after the daily quota window resets at
    // 00:00 UTC — so a user's saved links move as early as possible.
    const deferFn = new NodejsFunction(this, 'DeferProcessorFn', {
      functionName: naming.standard('defer-processor'),
      entry: path.join(__dirname, '../../../backend/src/handlers', 'defer-processor.ts'),
      handler: 'handler',
      runtime: lambda.Runtime.NODEJS_26_X,
      architecture: lambda.Architecture.ARM_64,
      tracing: lambda.Tracing.ACTIVE,
      bundling: { externalModules: ['@aws-sdk/*'], minify: true },
      // Scans deferred queues + per-owner dedupe/enqueue + SES sends; bounded (max observed ~0.3 s).
      timeout: cdk.Duration.seconds(60),
      memorySize: 512,
      environment: {
        ...commonEnv,
        DIGEST_FROM: digestFrom,
        DIGEST_SES_REGION: digestSesRegion,
        DIGEST_APP_URL: digestAppUrl,
      },
    });
    tables.documents.grantReadWriteData(deferFn);
    tables.batches.grantReadWriteData(deferFn);
    analysisQueue.grantSendMessages(deferFn);
    deferFn.addToRolePolicy(
      new iam.PolicyStatement({ actions: ['cognito-idp:ListUsers'], resources: [userPoolArn] })
    );
    deferFn.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['ses:SendEmail'],
        resources: [`arn:aws:ses:${digestSesRegion}:${this.account}:identity/*`],
      })
    );
    new events.Rule(this, 'DeferProcessorRule', {
      ruleName: naming.standard('defer-processor'),
      schedule: events.Schedule.cron({ minute: '30', hour: '0' }),
      targets: [new eventsTargets.LambdaFunction(deferFn)],
    });

    new ssm.StringParameter(this, 'ApiUrlParam', {
      parameterName: naming.ssm('api-url'),
      stringValue: httpApi.apiEndpoint,
    });
    new cdk.CfnOutput(this, 'ApiUrl', { value: httpApi.apiEndpoint });
  }
}
