import fs from 'node:fs/promises';
import path from 'node:path';

const UPLOADS_DIR = '/var/app/uploads';

export async function downloadReport(req: { query: { filename: string } }): Promise<Buffer> {
  const target = path.join(UPLOADS_DIR, req.query.filename);
  return fs.readFile(target);
}
