import { type CallExpression, Node, Project, SyntaxKind } from 'ts-morph';

export type AstPerformancePattern =
  | 'nested-loop'
  | 'db-or-io-in-loop'
  | 'blocking-sync-io'
  | 'unbounded-query'
  | 'potential-memory-leak';

export interface AstPerformanceSignal {
  file: string;
  line: number;
  endLine: number;
  pattern: AstPerformancePattern;
  severity: 'critical' | 'high' | 'medium' | 'low';
  message: string;
  evidence: string;
}

const ARRAY_ITERATION_METHODS = new Set([
  'forEach',
  'map',
  'filter',
  'reduce',
  'flatMap',
  'some',
  'every',
  'find',
  'findIndex',
]);

const DB_OR_NETWORK_METHODS = new Set([
  'query',
  'raw',
  'execute',
  'exec',
  'find',
  'findOne',
  'findMany',
  'findUnique',
  'findFirst',
  'findById',
  'create',
  'insert',
  'update',
  'updateOne',
  'updateMany',
  'delete',
  'deleteOne',
  'deleteMany',
  'save',
  'select',
  'fetch',
  'get',
  'post',
  'put',
  'patch',
  'request',
]);

const SYNC_IO_METHODS = new Set([
  'readFileSync',
  'writeFileSync',
  'appendFileSync',
  'readdirSync',
  'statSync',
  'existsSync',
  'execSync',
  'spawnSync',
  'pbkdf2Sync',
]);

const CODE_FILE_REGEX = /\.(?:ts|tsx|js|jsx|mjs|cjs)$/i;

function isLoopStatement(node: Node): boolean {
  const kind = node.getKind();
  return (
    kind === SyntaxKind.ForStatement ||
    kind === SyntaxKind.ForOfStatement ||
    kind === SyntaxKind.ForInStatement ||
    kind === SyntaxKind.WhileStatement ||
    kind === SyntaxKind.DoStatement
  );
}

function isArrayIterationCall(node: Node): boolean {
  if (node.getKind() !== SyntaxKind.CallExpression) return false;
  const call = node.asKindOrThrow(SyntaxKind.CallExpression);
  const expr = call.getExpression();
  if (expr.getKind() !== SyntaxKind.PropertyAccessExpression) return false;
  const prop = expr.asKindOrThrow(SyntaxKind.PropertyAccessExpression);
  if (!ARRAY_ITERATION_METHODS.has(prop.getName())) return false;
  // Require at least one callback argument so e.g. db.users.find({}) is not treated as an array loop
  const firstArg = call.getArguments()[0];
  if (!firstArg) return false;
  const argKind = firstArg.getKind();
  return argKind === SyntaxKind.ArrowFunction || argKind === SyntaxKind.FunctionExpression;
}

function isLoopNode(node: Node): boolean {
  return isLoopStatement(node) || isArrayIterationCall(node);
}

function countEnclosingLoops(node: Node): number {
  let count = 0;
  let current: Node | undefined = node.getParent();
  while (current) {
    if (isLoopNode(current)) {
      count += 1;
    } else if (
      current.getKind() === SyntaxKind.FunctionDeclaration ||
      current.getKind() === SyntaxKind.MethodDeclaration
    ) {
      // Stop crossing into separate named functions/methods, while allowing callbacks inside loops
      break;
    }
    current = current.getParent();
  }
  return count;
}

function isInsideAsyncOrHandlerFunction(node: Node): boolean {
  let current: Node | undefined = node.getParent();
  while (current) {
    if (
      (Node.isFunctionDeclaration(current) ||
        Node.isFunctionExpression(current) ||
        Node.isArrowFunction(current) ||
        Node.isMethodDeclaration(current)) &&
      current.isAsync()
    ) {
      return true;
    }
    current = current.getParent();
  }
  return false;
}

function getCallMethodName(call: CallExpression): string {
  const expr = call.getExpression();
  if (expr.getKind() === SyntaxKind.PropertyAccessExpression) {
    return expr.asKindOrThrow(SyntaxKind.PropertyAccessExpression).getName();
  }
  if (expr.getKind() === SyntaxKind.Identifier) {
    return expr.getText();
  }
  return '';
}

function looksLikeDbOrNetworkCall(call: CallExpression): boolean {
  const methodName = getCallMethodName(call);
  if (!DB_OR_NETWORK_METHODS.has(methodName)) return false;

  const fullExprText = call.getExpression().getText();
  if (methodName === 'get' && /^(?:cache|map|headers|req\.headers)\b/i.test(fullExprText)) {
    return false;
  }
  // If called directly on array/map-like variable without await and named 'find', require DB-like receiver
  if (
    methodName === 'find' &&
    !/(?:db|model|repo|collection|prisma|store|user|order|item|table)/i.test(fullExprText)
  ) {
    return false;
  }
  return true;
}

export function analyzePerformanceAst(
  files: ReadonlyArray<{ file: string; content: string }>,
): AstPerformanceSignal[] {
  const project = new Project({
    useInMemoryFileSystem: true,
    compilerOptions: { allowJs: true },
  });

  const signals: AstPerformanceSignal[] = [];

  for (const item of files) {
    if (!CODE_FILE_REGEX.test(item.file) || !item.content.trim()) {
      continue;
    }

    const virtualPath = `/virtual/${item.file.replace(/^\/+/, '')}`;
    const sourceFile = project.createSourceFile(virtualPath, item.content, { overwrite: true });
    const seenKeys = new Set<string>();

    const addSignal = (signal: AstPerformanceSignal): void => {
      const key = `${signal.file}:${signal.line}:${signal.pattern}`;
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        signals.push(signal);
      }
    };

    const timerState = { setInterval: false, clearInterval: false };

    sourceFile.forEachDescendant((node) => {
      const line = node.getStartLineNumber();
      const endLine = node.getEndLineNumber();
      const snippet = node.getText().split('\n')[0]?.trim().slice(0, 140) ?? '';

      // 1. Nested loops
      if (isLoopNode(node)) {
        const outerLoops = countEnclosingLoops(node);
        if (outerLoops >= 1) {
          addSignal({
            file: item.file,
            line,
            endLine,
            pattern: 'nested-loop',
            severity: outerLoops >= 2 ? 'high' : 'medium',
            message: `Nested loop (depth ${outerLoops + 1}) exhibits O(n^${outerLoops + 1}) time complexity on large inputs.`,
            evidence: snippet,
          });
        }
      }

      // 2. Await / DB / HTTP call inside a loop (N+1 or sequential I/O)
      if (node.getKind() === SyntaxKind.AwaitExpression) {
        const outerLoops = countEnclosingLoops(node);
        if (outerLoops >= 1) {
          addSignal({
            file: item.file,
            line,
            endLine,
            pattern: 'db-or-io-in-loop',
            severity: 'high',
            message:
              'Async await inside a loop executes I/O sequentially per iteration (N+1 query / latency bottleneck).',
            evidence: snippet,
          });
        }
      }

      if (node.getKind() === SyntaxKind.CallExpression) {
        const call = node.asKindOrThrow(SyntaxKind.CallExpression);
        const methodName = getCallMethodName(call);

        if (methodName === 'setInterval') timerState.setInterval = true;
        if (methodName === 'clearInterval') timerState.clearInterval = true;

        const outerLoops = countEnclosingLoops(node);
        if (outerLoops >= 1 && looksLikeDbOrNetworkCall(call)) {
          addSignal({
            file: item.file,
            line,
            endLine,
            pattern: 'db-or-io-in-loop',
            severity: 'high',
            message: `Database or network call "${methodName}()" inside a loop causes an N+1 query bottleneck.`,
            evidence: snippet,
          });
        }

        // 3. Blocking sync I/O inside async functions
        if (SYNC_IO_METHODS.has(methodName) && isInsideAsyncOrHandlerFunction(node)) {
          addSignal({
            file: item.file,
            line,
            endLine,
            pattern: 'blocking-sync-io',
            severity: 'high',
            message: `Synchronous "${methodName}()" blocks the Node.js event loop inside an async function.`,
            evidence: snippet,
          });
        }

        // 4. Unbounded DB find({}) without .limit()
        if (
          (methodName === 'find' || methodName === 'findMany') &&
          looksLikeDbOrNetworkCall(call)
        ) {
          const parentChainText = call.getParent()?.getParent()?.getText() ?? call.getText();
          const hasLimit = /\.limit\s*\(|\btake\s*:|\blimit\s*:/.test(parentChainText);
          const firstArgText = call.getArguments()[0]?.getText().trim() ?? '';
          if (!hasLimit && (firstArgText === '' || firstArgText === '{}')) {
            addSignal({
              file: item.file,
              line,
              endLine,
              pattern: 'unbounded-query',
              severity: 'medium',
              message: `Unbounded "${methodName}()" query without limit/pagination can exhaust memory as collection grows.`,
              evidence: snippet,
            });
          }
        }
      }
    });

    if (timerState.setInterval && !timerState.clearInterval) {
      addSignal({
        file: item.file,
        line: 1,
        endLine: 1,
        pattern: 'potential-memory-leak',
        severity: 'medium',
        message:
          'setInterval() registered without clearInterval() in module scope risks timer/memory leaks.',
        evidence: 'setInterval without matching clearInterval',
      });
    }
  }

  return signals;
}
