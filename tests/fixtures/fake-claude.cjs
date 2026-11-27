// Imitation de Claude Code pour les tests : mêmes commandes et même flux `stream-json` que la vraie
// version 2.1.332 (relevés sur un vrai échange), sans réseau ni quota.
// Lancée avec Node : `node fake-claude.cjs <arguments de claude>`.
//
// Variables (non retirées par Nucléus, car elles ne commencent ni par ANTHROPIC_ ni par CLAUDE) :
//   FAKE_CC_AUTH        « none » (non connecté), « api_key », sinon connecté par forfait
//   FAKE_CC_KEY_SOURCE  valeur d'apiKeySource annoncée au démarrage (« none » par défaut)
// Mots-clés dans le message : [limite] (forfait épuisé), [modèle] (modèle refusé), [muet] (arrêt sans
// résultat), [lent] (réponse lente, pour tester l'arrêt).
const fs = require('node:fs');

const args = process.argv.slice(2);
const out = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);
const option = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

if (args[0] === '--version') {
  process.stdout.write('2.1.999 (Claude Code)\n');
  process.exit(0);
}

if (args[0] === 'auth' && args[1] === 'status') {
  const mode = process.env.FAKE_CC_AUTH;
  if (mode === 'none') {
    out({ loggedIn: false, authMethod: 'none', apiProvider: 'firstParty' });
    process.exit(1);
  }
  out(
    mode === 'api_key'
      ? { loggedIn: true, authMethod: 'api_key', apiProvider: 'firstParty' }
      : {
          loggedIn: true,
          authMethod: 'claude.ai',
          apiProvider: 'firstParty',
          email: 'personne@exemple.fr',
          orgName: 'Exemple SA',
          subscriptionType: 'team',
        },
  );
  process.exit(0);
}

if (!args.includes('-p')) {
  process.stderr.write('mode non pris en charge par l’imitation\n');
  process.exit(2);
}

const model = option('--model') ?? 'claude-opus-5-5';
const effort = option('--effort');
const systemFile = option('--system-prompt-file');
const system = systemFile ? fs.readFileSync(systemFile, 'utf8') : '';
const session = 'session-de-test';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let prompt = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => (prompt += chunk));
process.stdin.on('end', () => void respond());

async function respond() {
  out({
    type: 'system',
    subtype: 'init',
    session_id: session,
    tools: args[args.indexOf('--tools') + 1] === '' ? [] : ['Bash'],
    mcp_servers: [],
    model,
    apiKeySource: process.env.FAKE_CC_KEY_SOURCE ?? 'none',
    served_by_anthropic: true,
  });
  out({ type: 'system', subtype: 'status', status: 'requesting', session_id: session });

  if (prompt.includes('[muet]')) {
    process.stderr.write('panne simulée\n');
    process.exit(3);
  }
  if (prompt.includes('[limite]')) {
    const resetsAt = Math.floor(Date.now() / 1000) + 3600;
    out({
      type: 'rate_limit_event',
      rate_limit_info: { status: 'rejected', resetsAt, rateLimitType: 'five_hour' },
      session_id: session,
    });
    out({
      type: 'result',
      subtype: 'success',
      is_error: true,
      api_error_status: 429,
      result: 'Usage limit reached.',
      session_id: session,
    });
    process.exit(1);
  }
  if (prompt.includes('[modèle]')) {
    out({
      type: 'result',
      subtype: 'success',
      is_error: true,
      api_error_status: 404,
      api_error_type: 'not_found_error',
      result: `There's an issue with the selected model (${model}).`,
      session_id: session,
    });
    process.exit(1);
  }

  const turns = (prompt.match(/^<(user|assistant)>$/gm) ?? []).length + 1;
  const leaked = Object.keys(process.env).filter((k) => /^(ANTHROPIC_|CLAUDE)/i.test(k));
  const text = [
    `Réponse de Claude Code (${model}${effort ? `, effort ${effort}` : ''}).`,
    `Instructions : « ${system.split('\n')[0]} ».`,
    `Tours reçus : ${turns}.`,
    leaked.length ? `Variables transmises : ${leaked.join(', ')}.` : 'Environnement propre.',
  ].join(' ');
  const event = (e) => out({ type: 'stream_event', event: e, session_id: session, parent_tool_use_id: null });

  event({ type: 'message_start', message: { model, role: 'assistant', content: [] } });
  event({ type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } });
  event({
    type: 'content_block_delta',
    index: 0,
    delta: { type: 'thinking_delta', thinking: 'Je relis la demande.' },
  });
  event({ type: 'content_block_stop', index: 0 });
  event({ type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } });
  const slow = prompt.includes('[lent]');
  for (const word of text.split(/(?<= )/)) {
    event({ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: word } });
    if (slow) await sleep(150);
  }
  event({ type: 'content_block_stop', index: 1 });
  event({ type: 'message_delta', delta: { stop_reason: 'end_turn', stop_details: null } });
  event({ type: 'message_stop' });
  out({
    type: 'rate_limit_event',
    rate_limit_info: { status: 'allowed', resetsAt: 0, rateLimitType: 'five_hour' },
    session_id: session,
  });
  out({
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: text,
    stop_reason: 'end_turn',
    usage: {
      input_tokens: 2,
      cache_creation_input_tokens: 600,
      cache_read_input_tokens: 0,
      output_tokens: 40,
    },
    session_id: session,
  });
}
