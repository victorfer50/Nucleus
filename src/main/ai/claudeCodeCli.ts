// Claude Code installé sur le poste : où le trouver, comment le lancer sans lui transmettre d'identifiants,
// et dans quel état il est (version, connexion). Aucune de ces vérifications ne consomme de quota.
import { spawn } from 'node:child_process';
import { statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import type { ClaudeCodeInfo } from '../../shared/types';

/** Ce que Nucléus lance : l'exécutable, précédé d'arguments fixes (tests : un script qui imite Claude Code). */
export interface ClaudeCodeCommand {
  command: string;
  prefixArgs: string[];
}

const EXECUTABLE = process.platform === 'win32' ? 'claude.exe' : 'claude';

/** Valeur d'une variable d'environnement, sans tenir compte de la casse (« Path » sous Windows). */
function envValue(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const key = Object.keys(env).find((k) => k.toUpperCase() === name);
  return key ? env[key] : undefined;
}

/**
 * Emplacement de l'installation officielle (`~/.local/bin`), puis le PATH.
 * Seul l'exécutable natif est accepté : il est lancé directement, sans passer par un interpréteur de commandes.
 */
export function findClaudeCode(env: NodeJS.ProcessEnv = process.env, home = homedir()): string | null {
  const dirs = [join(home, '.local', 'bin'), ...(envValue(env, 'PATH') ?? '').split(delimiter)];
  for (const dir of dirs) {
    if (!dir.trim()) continue;
    const candidate = join(dir.trim(), EXECUTABLE);
    try {
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      // Absent de ce dossier.
    }
  }
  return null;
}

/**
 * Environnement transmis à Claude Code. Toute variable qui changerait sa connexion ou sa facturation
 * (clé API, jeton, autre point d'accès, fournisseur cloud) est retirée, ainsi que celles d'une session
 * Claude Code parente (Nucléus lancé depuis un terminal de Claude, par exemple) : seule reste la connexion
 * par forfait enregistrée par « claude auth login ».
 */
export function cleanEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const clean: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) continue;
    const upper = key.toUpperCase();
    const sensitive = upper.startsWith('ANTHROPIC_') || upper.startsWith('CLAUDE');
    if (sensitive && upper !== 'CLAUDE_CONFIG_DIR') continue;
    clean[key] = value;
  }
  return clean;
}

export interface RunOptions {
  env: NodeJS.ProcessEnv;
  cwd?: string;
  timeoutMs: number;
}

/** Lance une commande courte de Claude Code et renvoie sa sortie. */
export function runClaudeCode(
  cmd: ClaudeCodeCommand,
  args: string[],
  { env, cwd, timeoutMs }: RunOptions,
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd.command, [...cmd.prefixArgs, ...args], {
      cwd,
      env: cleanEnv(env),
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk));
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr = (stderr + chunk).slice(-4000)));
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('Claude Code ne répond pas.'));
    }, timeoutMs);
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

const AUTH_LABELS: Record<string, string> = {
  api_key: 'une clé API',
  api_key_helper: 'un script de clé API',
  oauth_token: 'un jeton de connexion',
  third_party: 'un fournisseur cloud',
};

/** Lit `claude auth status --json` (champs connus seulement ; l'adresse e-mail n'est pas conservée). */
export function parseAuthStatus(stdout: string): Pick<
  ClaudeCodeInfo,
  'loggedIn' | 'subscription' | 'plan' | 'organization'
> & {
  authMethod: string | null;
} {
  let data: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(stdout);
    if (parsed && typeof parsed === 'object') data = parsed as Record<string, unknown>;
  } catch {
    // Sortie illisible : traitée comme « non connecté ».
  }
  const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null);
  const authMethod = text(data.authMethod);
  const loggedIn = data.loggedIn === true || (authMethod !== null && authMethod !== 'none');
  return {
    loggedIn,
    authMethod,
    subscription: loggedIn && authMethod === 'claude.ai',
    plan: text(data.subscriptionType),
    organization: text(data.orgName),
  };
}

/** État de Claude Code : version et connexion. Ne génère rien, donc ne consomme pas de quota. */
export async function inspectClaudeCode(
  cmd: ClaudeCodeCommand | null,
  options: { env: NodeJS.ProcessEnv; cwd?: string; timeoutMs?: number },
): Promise<ClaudeCodeInfo> {
  const info: ClaudeCodeInfo = {
    path: cmd?.command ?? null,
    version: null,
    loggedIn: false,
    subscription: false,
    plan: null,
    organization: null,
    problem: null,
  };
  if (!cmd) {
    return { ...info, problem: 'Claude Code est introuvable sur ce poste.' };
  }
  const run = { env: options.env, cwd: options.cwd, timeoutMs: options.timeoutMs ?? 20_000 };
  try {
    const version = await runClaudeCode(cmd, ['--version'], run);
    info.version = /\d+\.\d+\.\d+/.exec(version.stdout)?.[0] ?? null;
    const auth = parseAuthStatus((await runClaudeCode(cmd, ['auth', 'status', '--json'], run)).stdout);
    info.loggedIn = auth.loggedIn;
    info.subscription = auth.subscription;
    info.plan = auth.plan;
    info.organization = auth.organization;
    if (!auth.loggedIn) {
      info.problem = 'Claude Code n’est connecté à aucun compte : lancez « claude auth login ».';
    } else if (!auth.subscription) {
      const how = (auth.authMethod && AUTH_LABELS[auth.authMethod]) ?? 'un autre moyen';
      info.problem = `Claude Code est connecté par ${how}, pas par un forfait claude.ai : Nucléus ne l’utilise pas ainsi, pour éviter une facturation inattendue.`;
    }
  } catch (error) {
    info.problem = `Claude Code ne démarre pas : ${error instanceof Error ? error.message : String(error)}`;
  }
  return info;
}
