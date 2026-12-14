import fs from 'node:fs/promises';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';
import { StyleChunkModel } from '@reviewmesh/shared';
import { Project, SyntaxKind } from 'ts-morph';

export interface StyleCodeChunk {
  filePath: string;
  symbolName: string;
  content: string;
}

export interface EmbeddedStyleChunk extends StyleCodeChunk {
  embedding: number[];
}

export interface SimilarStyleMatch extends StyleCodeChunk {
  score: number;
}

export interface EmbeddingProvider {
  readonly name: string;
  embed(texts: string[]): Promise<number[][]>;
}

export class GeminiEmbeddingProvider implements EmbeddingProvider {
  public readonly name = 'gemini-embedding';
  private readonly ai: GoogleGenAI;
  private readonly model: string;

  constructor(options: { apiKey: string; model?: string }) {
    this.ai = new GoogleGenAI({ apiKey: options.apiKey });
    this.model = options.model ?? 'text-embedding-004';
  }

  public async embed(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    const response = await this.ai.models.embedContent({
      model: this.model,
      contents: texts,
    });
    const embeddings = response.embeddings ?? [];
    return texts.map((_, idx) => embeddings[idx]?.values ?? []);
  }
}

/**
 * Deterministic hashed token + trigram embedding vector for offline tests and benchmarks.
 */
export class LocalHashEmbeddingProvider implements EmbeddingProvider {
  public readonly name = 'local-hash-embedding';
  private readonly dims: number;

  constructor(dims = 128) {
    this.dims = dims;
  }

  public embed(texts: string[]): Promise<number[][]> {
    return Promise.resolve(texts.map((text) => this.embedSingle(text)));
  }

  private embedSingle(text: string): number[] {
    const vec = new Array<number>(this.dims).fill(0);
    const tokens = text
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .toLowerCase()
      .split(/[^a-z0-9_]+/)
      .filter((t) => t.length >= 2);

    for (const token of tokens) {
      let hash = 2166136261;
      for (let i = 0; i < token.length; i += 1) {
        hash ^= token.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
      }
      const bucket = Math.abs(hash) % this.dims;
      vec[bucket] = (vec[bucket] ?? 0) + 1;
    }

    const norm = Math.sqrt(vec.reduce((acc, v) => acc + v * v, 0));
    if (norm === 0) return vec;
    return vec.map((v) => v / norm);
  }
}

export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;

  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i += 1) {
    const va = a[i] ?? 0;
    const vb = b[i] ?? 0;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

export interface StyleVectorStore {
  upsertChunks(
    repositoryId: string,
    commitSha: string,
    chunks: EmbeddedStyleChunk[],
  ): Promise<void>;
  getChunks(repositoryId: string): Promise<EmbeddedStyleChunk[]>;
}

export class InMemoryStyleVectorStore implements StyleVectorStore {
  private readonly store = new Map<string, EmbeddedStyleChunk[]>();

  public upsertChunks(
    repositoryId: string,
    _commitSha: string,
    chunks: EmbeddedStyleChunk[],
  ): Promise<void> {
    this.store.set(repositoryId, chunks);
    return Promise.resolve();
  }

  public getChunks(repositoryId: string): Promise<EmbeddedStyleChunk[]> {
    return Promise.resolve(this.store.get(repositoryId) ?? []);
  }
}

export class MongoStyleVectorStore implements StyleVectorStore {
  public async upsertChunks(
    repositoryId: string,
    commitSha: string,
    chunks: EmbeddedStyleChunk[],
  ): Promise<void> {
    await StyleChunkModel.deleteMany({ repositoryId });
    if (chunks.length === 0) return;

    await StyleChunkModel.insertMany(
      chunks.map((chunk) => ({
        repositoryId,
        filePath: chunk.filePath,
        symbolName: chunk.symbolName,
        content: chunk.content,
        embedding: chunk.embedding,
        commitSha,
      })),
    );
  }

  public async getChunks(repositoryId: string): Promise<EmbeddedStyleChunk[]> {
    const docs = await StyleChunkModel.find({ repositoryId })
      .select('filePath symbolName content embedding')
      .lean();
    return docs.map((doc) => ({
      filePath: doc.filePath,
      symbolName: doc.symbolName,
      content: doc.content,
      embedding: doc.embedding,
    }));
  }
}

const SKIPPED_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'coverage', '.vite']);
const STYLE_FILE_EXTS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs']);

async function walkCodeFiles(root: string, dir: string, acc: string[]): Promise<void> {
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (!SKIPPED_DIRS.has(entry.name)) {
        await walkCodeFiles(root, path.join(dir, entry.name), acc);
      }
    } else if (entry.isFile() && STYLE_FILE_EXTS.has(path.extname(entry.name))) {
      acc.push(path.join(dir, entry.name));
    }
  }
}

export async function extractRepoStyleChunks(
  workspacePath: string,
  excludeRelativeFiles: ReadonlySet<string>,
  options?: { maxChunks?: number; includeDirs?: readonly string[] },
): Promise<StyleCodeChunk[]> {
  const root = path.resolve(workspacePath);
  const maxChunks = options?.maxChunks ?? 80;
  const searchRoots =
    options?.includeDirs && options.includeDirs.length > 0
      ? options.includeDirs.map((d) => path.resolve(root, d))
      : [root];

  const filePaths: string[] = [];
  for (const dir of searchRoots) {
    await walkCodeFiles(root, dir, filePaths);
  }

  const project = new Project({
    useInMemoryFileSystem: true,
    compilerOptions: { allowJs: true },
  });

  const chunks: StyleCodeChunk[] = [];
  for (const fullPath of filePaths) {
    if (chunks.length >= maxChunks) break;
    const relPath = path.relative(root, fullPath).replaceAll('\\', '/');
    if (excludeRelativeFiles.has(relPath)) continue;

    const raw = await fs.readFile(fullPath, 'utf8').catch(() => '');
    if (!raw.trim()) continue;

    const sourceFile = project.createSourceFile(`/rag/${relPath}`, raw, { overwrite: true });
    let extractedFromFile = 0;

    for (const fn of sourceFile.getFunctions()) {
      if (chunks.length >= maxChunks) break;
      const text = fn.getText();
      if (text.length < 40) continue;
      chunks.push({
        filePath: relPath,
        symbolName: fn.getName() ?? 'anonymousFunction',
        content: text.slice(0, 1200),
      });
      extractedFromFile += 1;
    }

    for (const cls of sourceFile.getClasses()) {
      if (chunks.length >= maxChunks) break;
      chunks.push({
        filePath: relPath,
        symbolName: cls.getName() ?? 'ClassDeclaration',
        content: cls.getText().slice(0, 1200),
      });
      extractedFromFile += 1;
    }

    if (extractedFromFile === 0) {
      const moduleVars = sourceFile
        .getDescendantsOfKind(SyntaxKind.VariableStatement)
        .slice(0, 4)
        .map((v) => v.getText())
        .join('\n');
      const snippet = (moduleVars || raw).slice(0, 1200);
      chunks.push({
        filePath: relPath,
        symbolName: path.basename(relPath),
        content: snippet,
      });
    }
  }

  return chunks;
}

export class RepoStyleRagService {
  private readonly embedder: EmbeddingProvider;
  private readonly store: StyleVectorStore;

  constructor(options?: { embedder?: EmbeddingProvider; store?: StyleVectorStore }) {
    this.embedder = options?.embedder ?? new LocalHashEmbeddingProvider();
    this.store = options?.store ?? new InMemoryStyleVectorStore();
  }

  public async indexWorkspace(params: {
    repositoryId: string;
    commitSha: string;
    workspacePath: string;
    excludeRelativeFiles?: ReadonlySet<string>;
    baselineDirs?: readonly string[];
    maxChunks?: number;
  }): Promise<number> {
    const chunks = await extractRepoStyleChunks(
      params.workspacePath,
      params.excludeRelativeFiles ?? new Set<string>(),
      {
        ...(params.maxChunks !== undefined ? { maxChunks: params.maxChunks } : {}),
        ...(params.baselineDirs !== undefined ? { includeDirs: params.baselineDirs } : {}),
      },
    );

    if (chunks.length === 0) {
      return 0;
    }

    const embeddings = await this.embedder.embed(
      chunks.map((c) => `${c.filePath} ${c.symbolName}\n${c.content}`),
    );

    const embedded: EmbeddedStyleChunk[] = chunks.map((chunk, idx) => ({
      ...chunk,
      embedding: embeddings[idx] ?? [],
    }));

    await this.store.upsertChunks(params.repositoryId, params.commitSha, embedded);
    return embedded.length;
  }

  public async queryConventions(params: {
    repositoryId: string;
    queryCode: string;
    topK?: number;
  }): Promise<SimilarStyleMatch[]> {
    const chunks = await this.store.getChunks(params.repositoryId);
    if (chunks.length === 0) return [];

    const [queryEmbedding] = await this.embedder.embed([params.queryCode]);
    if (!queryEmbedding || queryEmbedding.length === 0) return [];

    const scored = chunks.map((chunk) => ({
      filePath: chunk.filePath,
      symbolName: chunk.symbolName,
      content: chunk.content,
      score: cosineSimilarity(queryEmbedding, chunk.embedding),
    }));

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, params.topK ?? 3);
  }
}
