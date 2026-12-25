import { v7 as uuidv7 } from 'uuid';
import type { Tx } from '../../platform/db/client';
import { agentTurnBlocks } from '../../platform/db/schema';
import { md5 } from './block-texts';
import type { PlacedBlock } from './blocks';

/**
 * The manifest: which ready texts a reply carries and the values the code put in them — written with the draft, in its
 * own transaction, so there is no reply whose facts cannot be traced. The one writer of `agent_turn_blocks`.
 */
export async function insertTurnBlocks(
  tx: Tx,
  draft: { id: string; managerUserId: string; peerId: bigint; clientId: string | null },
  blocks: readonly PlacedBlock[],
): Promise<void> {
  if (blocks.length === 0) return;
  await tx.insert(agentTurnBlocks).values(
    blocks.map((b) => ({
      id: uuidv7(),
      draftId: draft.id,
      partNo: b.partNo,
      seq: b.seq,
      managerUserId: draft.managerUserId,
      peerId: draft.peerId,
      clientId: draft.clientId,
      kind: b.kind,
      tool: b.tool,
      locale: b.locale,
      value: b.value,
      rendered: b.rendered,
      renderedMd5: md5(b.rendered),
      textId: b.textId ?? null,
      sourceTable: b.source?.table ?? null,
      sourceId: b.source?.id ?? null,
      sourceRev: b.source?.rev ?? null,
      road: b.road,
    })),
  );
}
