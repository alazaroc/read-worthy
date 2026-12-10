#!/usr/bin/env bash
# Signs the MCP server in: reads the deployment values from SSM and runs the
# browser sign-in (`read-worthy-login`). Run it once; repeating it later only
# needs `node mcp-server/dist/login.js`, the values are saved with the token.
#
# Usage:  ./scripts/mcp-login.sh        # = make mcp-login ENV=prod

set -euo pipefail

ENV=${ENV:-prod}
PROJECT=read-worthy

ssm() { aws ssm get-parameter --name "/${PROJECT}/${ENV}/$1" --query Parameter.Value --output text; }

npm run build -w mcp-server >/dev/null

READ_WORTHY_API_URL=$(ssm api-url) \
READ_WORTHY_COGNITO_CLIENT_ID=$(ssm user-pool-client-id) \
READ_WORTHY_COGNITO_DOMAIN=$(ssm hosted-ui-domain) \
  node mcp-server/dist/login.js "$@"
