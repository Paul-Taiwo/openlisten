import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

type ActionClass =
  'scoped' | 'account' | 'super-admin' | 'public' | 'preference';

interface ActionEntry {
  action: string;
  kind: ActionClass;
  guards: string[];
  parse: string;
  origin: string;
}

const webRoot = fileURLToPath(new URL('..', import.meta.url));
const SOURCE_FOLDERS = ['app', 'lib', 'components'];
const SOURCE_FILE = /\.tsx?$/;
const DIRECTIVE = 'use server';
const GUARD_MODULES: Record<string, string> = {
  actionScope: 'auth/actionScope.ts',
  admitDerivedAction: 'auth/admitDerivedAction.ts',
  admitScopedAction: 'auth/admitScopedAction.ts',
  authorizedScope: 'auth/authorizedScope.ts',
  actionOrigin: 'auth/actionOrigin.ts',
  currentActor: 'auth/currentActor.ts',
  requireActor: 'auth/requireActor.ts',
  stepUpGate: 'auth/stepUpGate.ts',
  stepUpProof: 'auth/stepUpProof.ts',
};
const IN_ACTION = 'zod in the action';
const IN_CORE = 'zod in the core entry it calls';
const VIA_SCOPE = 'actionScope checks Origin';

const scoped = (action: string, parse = IN_ACTION): ActionEntry => ({
  action,
  kind: 'scoped',
  guards: ['actionScope'],
  parse,
  origin: VIA_SCOPE,
});

const admitted = (action: string): ActionEntry => ({
  action,
  kind: 'scoped',
  guards: ['admitScopedAction'],
  parse: 'admitScopedAction parses the input once after admission',
  origin: 'admitScopedAction runs actionScope, which checks Origin',
});

const INVENTORY: Record<string, ActionEntry> = {
  'lib/mcp/actions/issueMcpTokenAction.ts': admitted('issueMcpTokenAction'),
  'lib/samples/actions/loadSampleDataAction.ts': admitted(
    'loadSampleDataAction',
  ),
  'lib/oauth/actions/startConnectAction.ts': admitted('startConnectAction'),
  'lib/oauth/actions/activateConnectAction.ts': admitted(
    'activateConnectAction',
  ),
  'lib/oauth/actions/cancelConnectAction.ts': admitted('cancelConnectAction'),
  'lib/oauth/actions/loadLinearTeamsAction.ts': admitted(
    'loadLinearTeamsAction',
  ),
  'lib/mcp/actions/revokeMcpTokenAction.ts': {
    action: 'revokeMcpTokenAction',
    kind: 'scoped',
    guards: ['authorizedScope'],
    parse: IN_ACTION,
    origin:
      'authorizedScope checks Origin; revocation is a security reduction that remains available when admin product settings are unhealthy',
  },
  'lib/settings/actions/saveProjectAction.ts': admitted('saveProjectAction'),
  'lib/settings/actions/saveDefaultsAction.ts': {
    action: 'saveDefaultsAction',
    kind: 'scoped',
    guards: ['actionOrigin', 'actionScope', 'stepUpGate'],
    parse: 'zod in the action, after Origin and before scope',
    origin:
      'actionOrigin first; it keeps its Origin, parse, scope order and its invalid-versus-refused mapping',
  },
  'lib/settings/actions/xQueryAction.ts': admitted('xQueryAction'),
  'lib/settings/actions/saveSettingsTabAction.ts': {
    action: 'saveSettingsTabAction',
    kind: 'scoped',
    guards: ['admitDerivedAction'],
    parse: 'one zod parse in admitDerivedAction, before scope',
    origin:
      'admitDerivedAction checks Origin first; it derives the required capabilities from the parsed input, so it parses before scope',
  },
  'lib/projects/selectProject.ts': {
    action: 'selectProject',
    kind: 'scoped',
    guards: ['authorizedScope'],
    parse: 'scopeWorkspace parses the project id',
    origin:
      'authorizedScope checks Origin; it skips the admin-settings health check because choosing a project only sets cookies',
  },
  'lib/cost/actions/saveCostAction.ts': admitted('saveCostAction'),
  'lib/cost/actions/previewXAction.ts': admitted('previewXAction'),
  'lib/setup/saveKeywordsAction.ts': scoped('saveKeywordsAction'),
  'lib/setup/saveProductAction.ts': scoped('saveProductAction'),
  'lib/setup/saveRegionAction.ts': scoped('saveRegionAction'),
  'lib/setup/startListeningAction.ts': scoped('startListeningAction'),
  'lib/setup/generateSuggestionsAction.ts': scoped(
    'generateSuggestionsAction',
    'scopeWorkspace parses the project id; the draft is read from the database',
  ),
  'lib/connections/actions/testConnectionAction.ts': admitted(
    'testConnectionAction',
  ),
  'lib/connections/actions/saveConnectionsAction.ts': admitted(
    'saveConnectionsAction',
  ),
  'lib/feed/actions/countNewMentionsAction.ts': admitted(
    'countNewMentionsAction',
  ),
  'lib/feed/actions/setMentionStateAction.ts': admitted(
    'setMentionStateAction',
  ),
  'lib/feed/actions/relabelAction.ts': admitted('relabelAction'),
  'lib/suggestions/actions/dismissSuggestionAction.ts': admitted(
    'dismissSuggestionAction',
  ),
  'lib/suggestions/actions/acceptSuggestionAction.ts': admitted(
    'acceptSuggestionAction',
  ),
  'lib/suggestions/actions/suggestionEvidenceAction.ts': {
    action: 'suggestionEvidenceAction',
    kind: 'scoped',
    guards: ['authorizedScope'],
    parse: IN_ACTION,
    origin:
      'authorizedScope checks Origin; it skips the admin-settings health check because it only reads evidence',
  },
  'lib/members/changeMembershipAction.ts': scoped(
    'changeMembershipAction',
    IN_CORE,
  ),
  'lib/routes/actions/saveRoutesAction.ts': admitted('saveRoutesAction'),
  'lib/routes/actions/saveRouteAction.ts': admitted('saveRouteAction'),
  'lib/routes/actions/abandonDestinationAction.ts': admitted(
    'abandonDestinationAction',
  ),
  'lib/workspaces/actions/deleteWorkspaceAction.ts': admitted(
    'deleteWorkspaceAction',
  ),
  'lib/projects/actions/deleteProjectAction.ts': admitted(
    'deleteProjectAction',
  ),
  'lib/accounts/actions/deleteAccountAction.ts': {
    action: 'deleteAccountAction',
    kind: 'account',
    guards: ['actionOrigin', 'currentActor', 'stepUpProof'],
    parse: IN_ACTION,
    origin: 'actionOrigin',
  },
  'lib/routes/actions/testRouteAction.ts': admitted('testRouteAction'),
  'lib/routes/actions/testSavedRouteAction.ts': admitted(
    'testSavedRouteAction',
  ),
  'lib/budget/actions/editCapAction.ts': admitted('editCapAction'),
  'lib/workspaces/selectWorkspace.ts': {
    action: 'selectWorkspace',
    kind: 'account',
    guards: ['actionOrigin', 'currentActor'],
    parse: IN_ACTION,
    origin: 'actionOrigin',
  },
  'app/account/changePassword.ts': {
    action: 'changePassword',
    kind: 'account',
    guards: ['requireActor', 'actionOrigin'],
    parse: IN_CORE,
    origin: 'actionOrigin',
  },
  'app/account/logoutEverywhere.ts': {
    action: 'logoutEverywhere',
    kind: 'account',
    guards: ['requireActor', 'actionOrigin'],
    parse: 'no arguments',
    origin: 'actionOrigin',
  },
  'app/login/logout.ts': {
    action: 'logout',
    kind: 'account',
    guards: ['actionOrigin'],
    parse: 'no arguments',
    origin:
      'actionOrigin; it throws on a refused Origin, because its plain form callers have no refusal state',
  },
  'lib/admin/saveAdminAction.ts': {
    action: 'saveAdminAction',
    kind: 'super-admin',
    guards: ['actionOrigin', 'currentActor', 'stepUpProof'],
    parse: IN_ACTION,
    origin: 'actionOrigin',
  },
  'lib/oauth/actions/saveOAuthApplicationAction.ts': {
    action: 'saveOAuthApplicationAction',
    kind: 'super-admin',
    guards: ['actionOrigin', 'currentActor', 'stepUpProof'],
    parse: IN_ACTION,
    origin: 'actionOrigin',
  },
  'lib/admin/approveNetworkExceptionAction.ts': {
    action: 'approveNetworkExceptionAction',
    kind: 'super-admin',
    guards: ['actionOrigin', 'currentActor', 'stepUpProof'],
    parse: IN_ACTION,
    origin: 'actionOrigin',
  },
  'lib/admin/removeNetworkExceptionAction.ts': {
    action: 'removeNetworkExceptionAction',
    kind: 'super-admin',
    guards: ['actionOrigin', 'currentActor', 'stepUpProof'],
    parse: IN_ACTION,
    origin: 'actionOrigin',
  },
  'lib/admin/actions/resetAccountAction.ts': {
    action: 'resetAccountAction',
    kind: 'super-admin',
    guards: ['actionOrigin', 'currentActor', 'stepUpProof'],
    parse: IN_ACTION,
    origin: 'actionOrigin',
  },
  'lib/admin/actions/setWorkspacePlanAction.ts': {
    action: 'setWorkspacePlanAction',
    kind: 'super-admin',
    guards: ['actionOrigin', 'currentActor', 'stepUpProof'],
    parse: IN_CORE,
    origin: 'actionOrigin',
  },
  'lib/admin/actions/createWorkspaceAction.ts': {
    action: 'createWorkspaceAction',
    kind: 'super-admin',
    guards: ['actionOrigin', 'currentActor', 'stepUpProof'],
    parse: IN_CORE,
    origin: 'actionOrigin',
  },
  'lib/admin/actions/reissueOwnerLinkAction.ts': {
    action: 'reissueOwnerLinkAction',
    kind: 'super-admin',
    guards: ['actionOrigin', 'currentActor', 'stepUpProof'],
    parse: IN_CORE,
    origin: 'actionOrigin',
  },
  'lib/admin/actions/setSuperAdminAction.ts': {
    action: 'setSuperAdminAction',
    kind: 'super-admin',
    guards: ['actionOrigin', 'currentActor', 'stepUpProof'],
    parse: IN_ACTION,
    origin: 'actionOrigin',
  },
  'lib/admin/actions/unlockAccountAction.ts': {
    action: 'unlockAccountAction',
    kind: 'super-admin',
    guards: ['actionOrigin', 'currentActor', 'stepUpProof'],
    parse: IN_ACTION,
    origin: 'actionOrigin',
  },
  'lib/members/inspectInvitationAction.ts': {
    action: 'inspectInvitationAction',
    kind: 'public',
    guards: ['actionOrigin'],
    parse: IN_CORE,
    origin: 'actionOrigin, before sign-in',
  },
  'lib/members/acceptInvitationAction.ts': {
    action: 'acceptInvitationAction',
    kind: 'public',
    guards: ['actionOrigin'],
    parse: IN_CORE,
    origin: 'actionOrigin, before sign-in',
  },
  'app/bootstrap/createAccount.ts': {
    action: 'createAccount',
    kind: 'public',
    guards: ['actionOrigin'],
    parse: IN_CORE,
    origin: 'actionOrigin, before sign-in',
  },
  'app/signup/signup.ts': {
    action: 'signup',
    kind: 'public',
    guards: ['actionOrigin'],
    parse: IN_CORE,
    origin: 'actionOrigin, before sign-up',
  },
  'app/verify/verifyEmail.ts': {
    action: 'verifyEmail',
    kind: 'public',
    guards: ['actionOrigin'],
    parse: IN_CORE,
    origin: 'actionOrigin, before sign-in',
  },
  'app/login/login.ts': {
    action: 'login',
    kind: 'public',
    guards: ['actionOrigin'],
    parse: IN_CORE,
    origin: 'actionOrigin, before sign-in',
  },
  'app/forgot/requestReset.ts': {
    action: 'requestReset',
    kind: 'public',
    guards: ['actionOrigin'],
    parse: IN_CORE,
    origin: 'actionOrigin, before sign-in',
  },
  'app/recover/recoverAccount.ts': {
    action: 'recoverAccount',
    kind: 'public',
    guards: ['actionOrigin'],
    parse: IN_CORE,
    origin: 'actionOrigin, before sign-in',
  },
  'app/reset/resetPassword.ts': {
    action: 'resetPassword',
    kind: 'public',
    guards: ['actionOrigin'],
    parse: IN_CORE,
    origin: 'actionOrigin, before sign-in',
  },
  'lib/theme/toggleTheme.ts': {
    action: 'toggleTheme',
    kind: 'preference',
    guards: ['actionOrigin'],
    parse: 'no arguments',
    origin: 'actionOrigin; it only flips the theme cookie',
  },
};

function sourceFiles(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return SOURCE_FILE.test(entry.name) ? [path] : [];
  });
}

function parsed(path: string) {
  return ts.createSourceFile(
    path,
    readFileSync(path, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );
}

function isDirective(node: ts.Node) {
  return (
    ts.isExpressionStatement(node) &&
    ts.isStringLiteral(node.expression) &&
    node.expression.text === DIRECTIVE
  );
}

function hasModifier(node: ts.Node, kind: ts.SyntaxKind) {
  return (
    ts.canHaveModifiers(node) &&
    (ts.getModifiers(node) ?? []).some((modifier) => modifier.kind === kind)
  );
}

function prologue(file: ts.SourceFile) {
  const statements: ts.Statement[] = [];
  for (const statement of file.statements) {
    if (
      !ts.isExpressionStatement(statement) ||
      !ts.isStringLiteral(statement.expression)
    )
      break;
    statements.push(statement);
  }
  return statements;
}

function nestedDirectives(file: ts.SourceFile) {
  const top = new Set<ts.Node>(prologue(file));
  const found: number[] = [];
  const visit = (node: ts.Node) => {
    if (isDirective(node) && !top.has(node))
      found.push(file.getLineAndCharacterOfPosition(node.getStart()).line + 1);
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

function importedFrom(file: ts.SourceFile) {
  const modules = new Map<string, string>();
  for (const statement of file.statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier)
    )
      continue;
    const bindings = statement.importClause?.namedBindings;
    if (bindings === undefined || !ts.isNamedImports(bindings)) continue;
    for (const element of bindings.elements)
      modules.set(element.name.text, statement.moduleSpecifier.text);
  }
  return modules;
}

function exportsOf(file: ts.SourceFile) {
  return file.statements.flatMap((statement) => {
    if (ts.isExportDeclaration(statement) || ts.isExportAssignment(statement))
      return [{ name: statement.getText(), body: undefined, async: false }];
    if (!hasModifier(statement, ts.SyntaxKind.ExportKeyword)) return [];
    if (
      ts.isFunctionDeclaration(statement) &&
      statement.name !== undefined &&
      hasModifier(statement, ts.SyntaxKind.AsyncKeyword)
    )
      return [{ name: statement.name.text, body: statement.body, async: true }];
    return [
      { name: statement.getText().slice(0, 60), body: undefined, async: false },
    ];
  });
}

function calledNames(body: ts.Node | undefined) {
  const names = new Set<string>();
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression))
      names.add(node.expression.text);
    ts.forEachChild(node, visit);
  };
  if (body !== undefined) visit(body);
  return names;
}

function actionFiles() {
  return SOURCE_FOLDERS.flatMap((folder) => sourceFiles(join(webRoot, folder)))
    .map((path) => ({ path, file: parsed(path) }))
    .filter(({ file }) => prologue(file).some(isDirective))
    .map(({ path, file }) => ({ name: relative(webRoot, path), file }));
}

describe('exportsOf', () => {
  const source = (text: string) =>
    ts.createSourceFile('probe.ts', text, ts.ScriptTarget.Latest, true);
  const action = "'use server';\nexport async function doThingAction() {}\n";

  it('counts only a directly declared async function in an ordinary action file', () => {
    expect(exportsOf(source(action))).toMatchObject([
      { name: 'doThingAction', async: true },
    ]);
  });

  it.each([
    'const extraAction = async () => 1;\nexport { extraAction };',
    "export { other } from './other.ts';",
    "export * from './other.ts';",
    'export default doThingAction;',
    'export const value = 1;',
  ])('counts the extra export in %s', (extra) => {
    const exported = exportsOf(source(`${action}${extra}\n`));
    expect(exported).toHaveLength(2);
    expect(exported[1]?.async).toBe(false);
  });
});

describe('server action inventory', () => {
  const found = actionFiles();

  it('lists every server action file, and no file that is not one', () => {
    expect(found.map(({ name }) => name).sort()).toEqual(
      Object.keys(INVENTORY).sort(),
    );
  });

  it('declares server actions only as top-level directives', () => {
    const inline = SOURCE_FOLDERS.flatMap((folder) =>
      sourceFiles(join(webRoot, folder)),
    ).flatMap((path) =>
      nestedDirectives(parsed(path)).map(
        (line) => `${relative(webRoot, path)}:${String(line)}`,
      ),
    );
    expect(inline).toEqual([]);
  });

  it.each(found)(
    '$name exports one async action that calls its imported guards',
    ({ name, file }) => {
      const entry = INVENTORY[name];
      if (entry === undefined) throw new Error(`${name} is not classified`);
      const exported = exportsOf(file);
      expect(exported.map(({ name: exportName }) => exportName)).toEqual([
        entry.action,
      ]);
      const [action] = exported;
      expect(action?.async).toBe(true);
      const calls = calledNames(action?.body);
      const imports = importedFrom(file);
      for (const guard of entry.guards) {
        expect(calls.has(guard), `${name} calls ${guard}`).toBe(true);
        expect(
          imports.get(guard)?.endsWith(GUARD_MODULES[guard] ?? guard),
          `${name} imports ${guard} from ${GUARD_MODULES[guard] ?? guard}`,
        ).toBe(true);
      }
    },
  );
});
