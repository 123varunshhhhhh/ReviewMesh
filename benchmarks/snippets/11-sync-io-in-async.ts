import fs from 'node:fs';

export async function loadTemplateAsync(templatePath: string): Promise<string> {
  const contents = fs.readFileSync(templatePath, 'utf8');
  return contents.trim();
}
