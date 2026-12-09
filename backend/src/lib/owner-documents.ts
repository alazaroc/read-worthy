import { QueryCommand } from '@aws-sdk/lib-dynamodb';
import { TABLE_NAMES, type KnowledgeDocument } from '@app/shared';
import { ddb } from './dynamo.js';

// Aggregate/sentinel items that share the documents table and carry `ownerId`.
const SENTINEL = /^(COUNTS|USAGE|DEFERRED|FOCUS)#/;

/** Every document of one owner (byOwner GSI), without the sentinel items. */
export async function loadOwnerDocuments(ownerId: string): Promise<KnowledgeDocument[]> {
  const docs: KnowledgeDocument[] = [];
  let startKey: Record<string, unknown> | undefined;
  do {
    const page = await ddb.send(
      new QueryCommand({
        TableName: TABLE_NAMES.DOCUMENTS,
        IndexName: 'byOwner',
        KeyConditionExpression: 'ownerId = :o',
        ExpressionAttributeValues: { ':o': ownerId },
        ExclusiveStartKey: startKey,
      })
    );
    for (const item of (page.Items ?? []) as KnowledgeDocument[]) {
      if (!SENTINEL.test(item.documentId)) docs.push(item);
    }
    startKey = page.LastEvaluatedKey as Record<string, unknown> | undefined;
  } while (startKey);
  return docs;
}
