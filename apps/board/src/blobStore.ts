import type { BlobStore } from "@vercel/board/backend-postgres";

export interface BlobQueryable {
  query(
    text: string,
    values?: unknown[],
  ): Promise<{
    rows: Record<string, unknown>[];
  }>;
}

export function createPostgresBlobStore(db: BlobQueryable): BlobStore {
  return {
    async put(key, data, contentType) {
      await db.query(
        `insert into board_blobs (key, content_type, data)
         values ($1, $2, $3)
         on conflict (key) do nothing`,
        [key, contentType, Buffer.from(data)],
      );
    },

    async get(key) {
      const result = await db.query(`select content_type, data from board_blobs where key = $1`, [
        key,
      ]);
      const row = result.rows[0];
      if (!row) return null;

      const contentType = row.content_type;
      const raw = row.data;
      if (typeof contentType !== "string" || !(raw instanceof Uint8Array)) {
        return null;
      }
      return {
        contentType,
        data: raw,
      };
    },
  };
}
