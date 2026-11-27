import { useEffect, useState, type FormEvent } from 'react';
import type { AiEngine, AiStatus } from '../../../../shared/types';
import { claudeCodeAccount, useAi } from '../../stores/ai';
import { Button, Field, Segmented, controlStyles } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import styles from './Dialogs.module.css';

type Result = { ok: boolean; message: string } | null;

/** Réglages : moteur des réponses (clé API Anthropic ou Claude Code avec le forfait claude.ai). */
export function SettingsDialog({ close }: { close: () => void }) {
  const status = useAi((s) => s.status);
  const { load, setEngine } = useAi.getState();
  // Moteur affiché tout de suite au clic, avant la fin de la vérification de Claude Code.
  const [pending, setPending] = useState<AiEngine | null>(null);
  const [engineError, setEngineError] = useState<string | null>(null);

  useEffect(() => {
    void load();
  }, [load]);

  const engine = pending ?? status?.engine ?? 'anthropic';
  const choose = async (next: AiEngine) => {
    if (next === engine) return;
    setPending(next);
    setEngineError(await setEngine(next));
    setPending(null);
  };

  return (
    <>
      <header className={styles.head}>
        <span className={`${styles.disc} ${styles.neutral}`}>
          <Icon name="settings" size={22} />
        </span>
        <div>
          <h2 id="dialog-title">Réglages</h2>
          <p className={styles.sub}>Moteur des réponses des agents</p>
        </div>
      </header>

      <Field label="Moteur">
        <Segmented<AiEngine>
          label="Moteur des réponses"
          options={[
            { value: 'anthropic', label: 'Clé API Anthropic' },
            { value: 'claude-code', label: 'Claude Code (forfait)' },
          ]}
          value={engine}
          onChange={(v) => void choose(v)}
        />
      </Field>
      {engineError && (
        <p className={styles.error} role="alert">
          {engineError}
        </p>
      )}

      {engine === 'claude-code' ? (
        <ClaudeCodePanel status={pending ? null : status} />
      ) : (
        <AnthropicPanel status={pending ? null : status} />
      )}

      <footer className={styles.actions}>
        <Button onClick={close} autoFocus>
          Fermer
        </Button>
      </footer>
    </>
  );
}

function ResultLine({ result }: { result: Result }) {
  if (!result) return null;
  return (
    <p className={result.ok ? styles.success : styles.error} role={result.ok ? 'status' : 'alert'}>
      {result.message}
    </p>
  );
}

function AnthropicPanel({ status }: { status: AiStatus | null }) {
  const { setKey, removeKey, test } = useAi.getState();
  const [key, setKeyText] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result>(null);
  const simulated = status?.provider === 'fake';

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!key.trim() || busy) return;
    setBusy(true);
    const error = await setKey(key);
    setBusy(false);
    if (error) {
      setResult({ ok: false, message: error });
      return;
    }
    // La saisie est effacée aussitôt : la clé ne reste pas dans l'interface.
    setKeyText('');
    setResult({ ok: true, message: 'Clé enregistrée et chiffrée.' });
  };

  const check = async () => {
    setBusy(true);
    setResult(null);
    setResult(await test());
    setBusy(false);
  };

  return (
    <section className={styles.panel} aria-label="Anthropic">
      <div className={styles.providerRow}>
        <b>Anthropic</b>
        <span className={styles.badge} data-ok={status?.configured || undefined} data-testid="ai-status">
          {!status
            ? 'Vérification…'
            : simulated
              ? 'Fournisseur simulé (développement)'
              : status.configured
                ? `Clé enregistrée · …${status.keyHint ?? ''}`
                : 'Aucune clé enregistrée'}
        </span>
      </div>

      <form onSubmit={(e) => void save(e)}>
        <Field label={status?.configured ? 'Remplacer la clé API' : 'Clé API'} htmlFor="ai-key">
          <input
            id="ai-key"
            className={`${controlStyles.input} ${controlStyles.mono}`}
            type="password"
            autoComplete="off"
            spellCheck={false}
            placeholder="sk-ant-…"
            value={key}
            onChange={(e) => setKeyText(e.target.value)}
          />
        </Field>
        <div className={styles.inlineActions}>
          <Button type="submit" variant="primary" icon="key" disabled={!key.trim() || busy}>
            Enregistrer la clé
          </Button>
          <Button onClick={() => void check()} disabled={busy || !status?.configured}>
            Tester la connexion
          </Button>
          {status?.configured && !simulated && (
            <Button
              variant="quietDanger"
              onClick={() => {
                void removeKey();
                setResult(null);
              }}
              disabled={busy}
            >
              Supprimer la clé
            </Button>
          )}
        </div>
      </form>

      <ResultLine result={result} />
      {status && !status.encryptionAvailable && !simulated && (
        <p className={styles.error}>
          Le chiffrement du système est indisponible : aucune clé ne peut être enregistrée sur ce poste.
        </p>
      )}

      <p className={styles.note}>
        La clé est chiffrée par Windows et reste dans le processus principal de Nucléus : l’interface ne peut
        pas la relire. Créez-la dans la console Anthropic (console.anthropic.com). Les réponses des agents
        sont facturées sur votre compte, selon le modèle choisi pour chaque agent.
      </p>
    </section>
  );
}

function claudeCodeBadge(status: AiStatus | null): string {
  const info = status?.claudeCode;
  if (!info) return 'Vérification…';
  if (!info.problem) return `Prêt · ${claudeCodeAccount(status)}`;
  if (!info.path) return 'Introuvable';
  return info.loggedIn ? 'Connexion non acceptée' : 'Non connecté';
}

function ClaudeCodePanel({ status }: { status: AiStatus | null }) {
  const { test } = useAi.getState();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result>(null);
  const info = status?.claudeCode ?? null;

  const check = async () => {
    setBusy(true);
    setResult(null);
    setResult(await test());
    setBusy(false);
  };

  return (
    <section className={styles.panel} aria-label="Claude Code">
      <div className={styles.providerRow}>
        <b>Claude Code</b>
        <span className={styles.badge} data-ok={(info && !info.problem) || undefined} data-testid="ai-status">
          {claudeCodeBadge(status)}
        </span>
      </div>

      {info && (
        <dl className={styles.facts}>
          <dt>Programme</dt>
          <dd className={controlStyles.mono} data-testid="claude-code-path">
            {info.path ?? 'non trouvé'}
            {info.version ? ` · version ${info.version}` : ''}
          </dd>
          <dt>Compte</dt>
          <dd>
            {!info.loggedIn
              ? 'non connecté'
              : info.subscription
                ? claudeCodeAccount(status)
                : 'connecté sans forfait claude.ai'}
          </dd>
        </dl>
      )}
      {info?.problem && !result && (
        <p className={styles.error} role="alert">
          {info.problem}
        </p>
      )}
      {info && !info.path && (
        <p className={styles.note}>
          Installez-le depuis PowerShell :{' '}
          <code className={styles.code}>irm https://claude.ai/install.ps1 | iex</code>, puis connectez-le à
          votre compte : <code className={styles.code}>claude auth login</code>.
        </p>
      )}
      {info?.path && !info.loggedIn && (
        <p className={styles.note}>
          Connectez-le à votre compte depuis PowerShell :{' '}
          <code className={styles.code}>{'& "$env:USERPROFILE\\.local\\bin\\claude.exe" auth login'}</code>
        </p>
      )}

      <div className={styles.inlineActions}>
        <Button onClick={() => void check()} disabled={busy || !status}>
          Vérifier
        </Button>
      </div>
      <ResultLine result={result} />

      <p className={styles.note}>
        Chaque réponse lance Claude Code sur ce poste avec votre connexion claude.ai : elle est prise sur le
        quota de votre forfait, sans facturation API. Claude Code est lancé sans outils ni personnalisations,
        et n’enregistre aucune session ; Nucléus lui renvoie l’historique à chaque tour, ce qui consomme
        davantage de quota sur les longues conversations. La longueur maximale de réponse des agents ne
        s’applique pas.
      </p>
      <p className={styles.note}>
        Usage personnel uniquement : Anthropic réserve la connexion par forfait à ses propres applications, et
        ce branchement reste à vos risques.
      </p>
    </section>
  );
}
