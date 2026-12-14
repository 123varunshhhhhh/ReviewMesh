import { exec } from 'node:child_process';

export function exportArchive(req: { query: { folder: string } }): Promise<string> {
  const folder = req.query.folder;
  return new Promise((resolve, reject) => {
    exec(`tar -czf /tmp/archive.tar.gz ${folder}`, (err, stdout) => {
      if (err) reject(err);
      else resolve(stdout);
    });
  });
}
