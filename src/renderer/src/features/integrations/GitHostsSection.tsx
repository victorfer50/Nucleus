import { useEffect, useState, type FormEvent } from 'react';
import {
  DEFAULT_GIT_HOST_URLS,
  GIT_HOSTS,
  GIT_HOST_NAMES,
  gitHostTokenPage,
  type GitHost,
  type GitHostAccount,
} from '../../../../shared/gitHosting';
import { useDialogs } from '../../stores/dialogs';
import { useGitHosts } from '../../stores/gitHosts';
import { useToast } from '../../stores/toast';
import { Button, Field, controlStyles } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { Section } from '../settings/parts';
import settingsStyles from '../settings/Settings.module.css';
import { GitHostMark } from './GitHostMark';
import styles from './Integrations.module.css';

const dateTime = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short' });

const openExternal = (url: string) => window.open(url, '_blank', 'noopener');

const SUMMARY: Record<GitHost, string> = {
  github: 'Dépôts créés sur votre compte github.com',
  gitlab: 'Projets créés sur gitlab.com ou sur votre serveur GitLab',
};

const STEPS: Record<GitHost, string[]> = {
  github: [
    'Ouvrez la page de création du jeton (bouton ci-dessous) et connectez-vous à GitHub.',
    'Le nom « Nucléus » et la case « repo » sont déjà remplis : elle permet de créer des dépôts. Choisissez une date d’expiration puis « Generate token ».',
    'Copiez le jeton (ghp_…) et collez-le ici : il n’est montré qu’une fois.',
  ],
  gitlab: [
    'Ouvrez la page des jetons d’accès personnels (bouton ci-dessous) et connectez-vous à GitLab.',
    'Le nom « Nucléus » et la portée « api » sont déjà remplis : elle permet de créer des projets. Choisissez une date d’expiration puis « Create personal access token ».',
    'Copiez le jeton (glpat-…) et collez-le ici : il n’est montré qu’une fois.',
  ],
};

/** Réglages › Intégrations › Hébergement du code : un compte GitHub et un compte GitLab au plus. */
export function GitHostsSection() {
  const accounts = useGitHosts((s) => s.accounts);
  const load = useGitHosts((s) => s.load);
  const [editing, setEditing] = useState<GitHost | null>(null);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <Section title="Hébergement du code">
      <p className={styles.sectionNote}>
        Reliez votre compte GitHub ou GitLab : « Initialiser Git » pourra créer le dépôt sur ce compte et le
        relier au dossier du projet. Nucléus ne fait ni commit ni envoi ; le jeton sert seulement à vérifier
        le compte et à créer les dépôts.
      </p>
      {accounts === null && <p className={styles.empty}>Chargement…</p>}
      {accounts !== null &&
        GIT_HOSTS.map((kind) => {
          const account = accounts.find((a) => a.kind === kind);
          if (editing === kind) {
            return (
              <GitHostEditor key={kind} kind={kind} existing={account} onClose={() => setEditing(null)} />
            );
          }
          return account ? (
            <GitHostRow key={kind} account={account} onEdit={() => setEditing(kind)} />
          ) : (
            <div key={kind} className={styles.row} data-testid="git-host">
              <GitHostMark kind={kind} />
              <div className={styles.main}>
                <div className={styles.nameLine}>
                  <b>{GIT_HOST_NAMES[kind]}</b>
                  <span className={styles.status}>Non relié</span>
                </div>
                <span>{SUMMARY[kind]}</span>
              </div>
              <div className={styles.rowActions}>
                <Button icon="plug" onClick={() => setEditing(kind)}>
                  Relier mon compte
                </Button>
              </div>
            </div>
          );
        })}
    </Section>
  );
}

function GitHostRow({ account, onEdit }: { account: GitHostAccount; onEdit: () => void }) {
  const { test, remove } = useGitHosts.getState();
  const testing = useGitHosts((s) => s.testing === account.kind);
  const openDialog = useDialogs((s) => s.open);
  const service = GIT_HOST_NAMES[account.kind];
  const server =
    account.kind === 'gitlab' && account.baseUrl !== DEFAULT_GIT_HOST_URLS.gitlab
      ? ` · ${account.baseUrl.replace(/^https?:\/\//, '')}`
      : '';

  const askRemove = () =>
    openDialog({
      kind: 'confirm',
      title: `Déconnecter ${service} ?`,
      body:
        `Le compte ${account.login} et son jeton chiffré seront retirés de Nucléus. Les dépôts déjà créés ` +
        `restent sur ${service} et dans vos dossiers. Le jeton reste valable chez ${service} : révoquez-le ` +
        'là-bas si vous ne l’utilisez plus.',
      confirmLabel: 'Déconnecter',
      onConfirm: () => remove(account.kind),
    });

  const check = async () => {
    const result = await test(account.kind);
    if (result?.status === 'ok') useToast.getState().show(`${service} : compte ${result.login} vérifié.`);
  };

  return (
    <div className={styles.row} data-testid="git-host">
      <GitHostMark kind={account.kind} />
      <div className={styles.main}>
        <div className={styles.nameLine}>
          <b>{service}</b>
          <span className={styles.status} data-status={account.status} data-testid="git-host-status">
            <Icon name={account.status === 'ok' ? 'check' : 'alert'} size={13} strokeWidth={2.2} />
            {account.status === 'ok' ? 'Connecté' : 'En erreur'}
          </span>
        </div>
        <span>
          Connecté en tant que <b className={styles.login}>{account.login}</b>
          {server}
          {' · '}
          <span className={styles.nowrap}>jeton …{account.secretHint}</span>
        </span>
        {account.status === 'error' && account.statusMessage && (
          <span className={styles.rowError} role="alert">
            {account.statusMessage}
          </span>
        )}
        <span className={styles.rowMeta}>Vérifié le {dateTime.format(new Date(account.checkedAt))}</span>
      </div>
      <div className={styles.rowActions}>
        <Button onClick={() => void check()} disabled={testing}>
          {testing ? 'Test…' : 'Tester'}
        </Button>
        <button
          type="button"
          className={settingsStyles.iconButton}
          aria-label={`Changer le jeton ${service}`}
          title="Changer le jeton"
          onClick={onEdit}
        >
          <Icon name="edit" size={16} />
        </button>
        <button
          type="button"
          className={settingsStyles.iconButton}
          aria-label={`Déconnecter ${service}`}
          title="Déconnecter"
          onClick={askRemove}
        >
          <Icon name="unlink" size={16} />
        </button>
      </div>
    </div>
  );
}

function GitHostEditor({
  kind,
  existing,
  onClose,
}: {
  kind: GitHost;
  existing?: GitHostAccount;
  onClose: () => void;
}) {
  const service = GIT_HOST_NAMES[kind];
  const save = useGitHosts((s) => s.save);
  const [baseUrl, setBaseUrl] = useState(
    existing && existing.baseUrl !== DEFAULT_GIT_HOST_URLS.gitlab ? existing.baseUrl : '',
  );
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const complete = token.trim() !== '';
  const insecure = kind === 'gitlab' && /^http:\/\//i.test(baseUrl.trim());
  const page = gitHostTokenPage(kind, baseUrl);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!complete || busy) return;
    setBusy(true);
    setError(null);
    const message = await save({ kind, baseUrl, token });
    setBusy(false);
    if (message) {
      setError(message);
      return;
    }
    // Le jeton est effacé aussitôt : il ne reste pas dans l'interface.
    setToken('');
    useToast.getState().show(`Compte ${service} relié.`);
    onClose();
  };

  return (
    <form
      className={styles.editor}
      onSubmit={(e) => void submit(e)}
      aria-label={existing ? `Changer le jeton ${service}` : `Relier un compte ${service}`}
      autoComplete="off"
    >
      <div className={styles.editorHead}>
        <GitHostMark kind={kind} size={40} />
        <div>
          <b className={styles.editorTitle}>
            {existing ? `Changer le jeton ${service}` : `Relier mon compte ${service}`}
          </b>
          <span className={styles.editorSub}>{SUMMARY[kind]}</span>
        </div>
      </div>

      <div className={styles.fields}>
        {kind === 'gitlab' && (
          <Field label="Serveur GitLab (facultatif)" htmlFor="git-host-url">
            <input
              id="git-host-url"
              className={controlStyles.input}
              value={baseUrl}
              maxLength={500}
              placeholder={DEFAULT_GIT_HOST_URLS.gitlab}
              spellCheck={false}
              onChange={(e) => setBaseUrl(e.target.value)}
            />
            <span className={styles.hint}>
              Laissez vide pour gitlab.com, ou indiquez l’adresse de votre serveur.
            </span>
          </Field>
        )}
        <Field label="Jeton d’accès personnel" htmlFor="git-host-token">
          <input
            id="git-host-token"
            className={`${controlStyles.input} ${controlStyles.mono}`}
            type="password"
            value={token}
            maxLength={2000}
            placeholder={kind === 'github' ? 'ghp_…' : 'glpat-…'}
            spellCheck={false}
            autoFocus
            onChange={(e) => setToken(e.target.value)}
          />
        </Field>
      </div>

      {insecure && (
        <p className={styles.warning} role="note">
          <Icon name="alert" size={14} strokeWidth={2.2} />
          Adresse en http : le jeton circulera en clair sur le réseau. Préférez https si le serveur le permet.
        </p>
      )}

      <div className={styles.help}>
        <b>Où trouver le jeton ?</b>
        <ol>
          {STEPS[kind].map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
        <div className={styles.helpActions}>
          {page && (
            <Button icon="external" onClick={() => openExternal(page)}>
              Ouvrir la page des jetons
            </Button>
          )}
        </div>
      </div>

      {error && (
        <p className={styles.formError} role="alert">
          {error}
        </p>
      )}
      <div className={settingsStyles.actions}>
        <Button onClick={onClose} disabled={busy}>
          Annuler
        </Button>
        <Button type="submit" variant="primary" icon="plug" disabled={!complete || busy}>
          {busy ? 'Vérification du compte…' : 'Vérifier et relier'}
        </Button>
      </div>
    </form>
  );
}
