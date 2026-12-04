import { useEffect, useState, type FormEvent } from 'react';
import { LIMITS } from '../../../../shared/catalog';
import type { Integration, IntegrationKind } from '../../../../shared/types';
import { useDialogs } from '../../stores/dialogs';
import { useIntegrations } from '../../stores/integrations';
import { useToast } from '../../stores/toast';
import { Button, Field, controlStyles } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { Section } from '../settings/parts';
import { GitHostsSection } from './GitHostsSection';
import settingsStyles from '../settings/Settings.module.css';
import styles from './Integrations.module.css';
import { ConnectionStatus, ServiceMark } from './ServiceMark';
import { SERVICES, SERVICE_ORDER, tokenPage, trelloAuthorizeUrl } from './services';

const dateTime = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short' });

const openExternal = (url: string) => window.open(url, '_blank', 'noopener');

/** Réglages › Intégrations : services de tickets (lecture seule) et hébergement du code (GitHub, GitLab). */
export function IntegrationsTab() {
  const items = useIntegrations((s) => s.items);
  const load = useIntegrations((s) => s.load);
  // null : rien ; 'new' : choix du service ; un service : création ; sinon : modification d'une connexion.
  const [editing, setEditing] = useState<null | 'new' | IntegrationKind | { id: string }>(null);

  useEffect(() => {
    void load();
  }, [load]);

  const close = () => setEditing(null);
  const creating = typeof editing === 'string';

  return (
    <>
      <p className={settingsStyles.note}>
        Reliez Nucléus à vos outils de tickets pour les consulter dans chaque projet (onglet « Tickets » du
        panneau d’informations) et en discuter avec vos agents. L’accès est en lecture seule : Nucléus ne
        modifie rien. Les jetons sont chiffrés par Windows, restent dans le processus principal et ne sont
        envoyés qu’au service concerné.
      </p>

      <Section title={`Tickets · connexions (${items?.length ?? 0})`}>
        {items === null && <p className={styles.empty}>Chargement…</p>}
        {items?.length === 0 && !creating && (
          <p className={styles.empty}>Aucune connexion pour l’instant : ajoutez-en une ci-dessous.</p>
        )}
        {items?.map((integration) =>
          typeof editing === 'object' && editing?.id === integration.id ? (
            <IntegrationEditor
              key={integration.id}
              kind={integration.kind}
              existing={integration}
              onClose={close}
            />
          ) : (
            <IntegrationRow
              key={integration.id}
              integration={integration}
              onEdit={() => setEditing({ id: integration.id })}
            />
          ),
        )}
        {editing === 'new' && <KindPicker onPick={(kind) => setEditing(kind)} onCancel={close} />}
        {typeof editing === 'string' && editing !== 'new' && (
          <IntegrationEditor kind={editing} onClose={close} />
        )}
      </Section>

      {!creating && (
        <div className={settingsStyles.actions}>
          <Button variant="primary" icon="plus" onClick={() => setEditing('new')}>
            Nouvelle connexion
          </Button>
        </div>
      )}

      <GitHostsSection />
    </>
  );
}

function KindPicker({ onPick, onCancel }: { onPick: (kind: IntegrationKind) => void; onCancel: () => void }) {
  return (
    <div className={styles.editor} role="group" aria-label="Choisir le service">
      <b className={styles.editorTitle}>Quel service voulez-vous relier ?</b>
      <div className={styles.kinds}>
        {SERVICE_ORDER.map((kind) => (
          <button key={kind} type="button" className={styles.kind} onClick={() => onPick(kind)}>
            <ServiceMark kind={kind} size={34} />
            <span>
              <b>{SERVICES[kind].name}</b>
              <span>{SERVICES[kind].summary}</span>
            </span>
          </button>
        ))}
      </div>
      <div className={settingsStyles.actions}>
        <Button onClick={onCancel}>Annuler</Button>
      </div>
    </div>
  );
}

function IntegrationRow({ integration, onEdit }: { integration: Integration; onEdit: () => void }) {
  const { test, remove } = useIntegrations.getState();
  const testing = useIntegrations((s) => s.testing === integration.id);
  const openDialog = useDialogs((s) => s.open);
  const service = SERVICES[integration.kind];
  const projects = integration.sourceCount;

  const askRemove = () =>
    openDialog({
      kind: 'confirm',
      title: 'Supprimer la connexion ?',
      body:
        `La connexion « ${integration.name} » et son jeton chiffré seront supprimés` +
        (projects
          ? `, ainsi que ses sources reliées à ${projects > 1 ? `${projects} projets` : 'un projet'} et leurs tickets copiés.`
          : '.') +
        ' Les conversations déjà créées sont conservées. Le jeton reste valable chez ' +
        `${service.name} : révoquez-le là-bas si vous ne l’utilisez plus.`,
      confirmLabel: 'Supprimer la connexion',
      onConfirm: () => remove(integration.id),
    });

  const check = async () => {
    const result = await test(integration.id);
    if (result?.status === 'ok') useToast.getState().show(`${result.name} : connexion réussie.`);
  };

  return (
    <div className={styles.row} data-testid="integration">
      <ServiceMark kind={integration.kind} />
      <div className={styles.main}>
        <div className={styles.nameLine}>
          <b>{integration.name}</b>
          <ConnectionStatus integration={integration} />
        </div>
        <span>
          {integration.accountLabel ? `Connecté en tant que ${integration.accountLabel}` : service.name}
          {` · jeton …${integration.secretHint}`}
          {projects ? ` · ${projects > 1 ? `${projects} projets` : '1 projet'}` : ''}
        </span>
        {integration.status === 'error' && integration.statusMessage && (
          <span className={styles.rowError} role="alert">
            {integration.statusMessage}
          </span>
        )}
        {integration.checkedAt && (
          <span className={styles.rowMeta}>
            Vérifiée le {dateTime.format(new Date(integration.checkedAt))}
          </span>
        )}
      </div>
      <div className={styles.rowActions}>
        <Button onClick={() => void check()} disabled={testing}>
          {testing ? 'Test…' : 'Tester'}
        </Button>
        <button
          type="button"
          className={settingsStyles.iconButton}
          aria-label={`Modifier « ${integration.name} »`}
          title="Modifier"
          onClick={onEdit}
        >
          <Icon name="edit" size={16} />
        </button>
        <button
          type="button"
          className={settingsStyles.iconButton}
          aria-label={`Supprimer « ${integration.name} »`}
          title="Supprimer"
          onClick={askRemove}
        >
          <Icon name="trash" size={16} />
        </button>
      </div>
    </div>
  );
}

function IntegrationEditor({
  kind,
  existing,
  onClose,
}: {
  kind: IntegrationKind;
  existing?: Integration;
  onClose: () => void;
}) {
  const service = SERVICES[kind];
  const save = useIntegrations((s) => s.save);
  const [name, setName] = useState(existing?.name ?? '');
  const [baseUrl, setBaseUrl] = useState(existing?.baseUrl ?? '');
  const [username, setUsername] = useState(existing?.username ?? '');
  const [key, setKey] = useState('');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // À la modification, un jeton vide garde celui enregistré (Trello : clé et jeton vont ensemble).
  const secretGiven = token.trim() !== '' || (kind === 'trello' && key.trim() !== '');
  const complete =
    (!service.baseUrl || baseUrl.trim() !== '') &&
    (!service.username || username.trim() !== '') &&
    (existing
      ? !secretGiven || (token.trim() !== '' && (kind !== 'trello' || key.trim() !== ''))
      : token.trim() !== '' && (kind !== 'trello' || key.trim() !== ''));
  const insecure = kind === 'gemini' && /^http:\/\//i.test(baseUrl.trim());
  const page = tokenPage(kind, baseUrl);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!complete || busy) return;
    setBusy(true);
    setError(null);
    const message = await save(existing?.id ?? null, {
      kind,
      name,
      baseUrl,
      username,
      ...(secretGiven ? { secret: kind === 'trello' ? { token, key } : { token } } : {}),
    });
    setBusy(false);
    if (message) {
      setError(message);
      return;
    }
    // Les saisies sont effacées aussitôt : le jeton ne reste pas dans l'interface.
    setToken('');
    setKey('');
    useToast
      .getState()
      .show(existing ? 'Connexion mise à jour.' : `Connexion à ${service.name} enregistrée.`);
    onClose();
  };

  const keepHint = existing ? `Laisser vide pour garder le jeton …${existing.secretHint}` : undefined;

  return (
    <form
      className={styles.editor}
      onSubmit={(e) => void submit(e)}
      aria-label={existing ? `Modifier la connexion ${existing.name}` : `Nouvelle connexion ${service.name}`}
      autoComplete="off"
    >
      <div className={styles.editorHead}>
        <ServiceMark kind={kind} size={40} />
        <div>
          <b className={styles.editorTitle}>
            {existing ? `Modifier « ${existing.name} »` : `Connexion à ${service.name}`}
          </b>
          <span className={styles.editorSub}>{service.summary} · lecture seule</span>
        </div>
      </div>

      <div className={styles.fields}>
        {service.baseUrl && (
          <Field label={service.baseUrl.label} htmlFor="integration-url">
            <input
              id="integration-url"
              className={controlStyles.input}
              value={baseUrl}
              maxLength={500}
              placeholder={service.baseUrl.placeholder}
              spellCheck={false}
              autoFocus
              onChange={(e) => setBaseUrl(e.target.value)}
            />
            <span className={styles.hint}>{service.baseUrl.hint}</span>
          </Field>
        )}
        {service.username && (
          <Field label={service.username.label} htmlFor="integration-user">
            <input
              id="integration-user"
              className={controlStyles.input}
              type={service.username.type}
              value={username}
              maxLength={200}
              placeholder={service.username.placeholder}
              spellCheck={false}
              onChange={(e) => setUsername(e.target.value)}
            />
          </Field>
        )}
        {service.key && (
          <Field label={service.key.label} htmlFor="integration-key">
            <input
              id="integration-key"
              className={`${controlStyles.input} ${controlStyles.mono}`}
              type="password"
              value={key}
              maxLength={2000}
              placeholder={existing ? 'Laisser vide pour garder la clé enregistrée' : service.key.placeholder}
              spellCheck={false}
              autoFocus={!service.baseUrl}
              onChange={(e) => setKey(e.target.value)}
            />
          </Field>
        )}
        <Field label={service.token.label} htmlFor="integration-token">
          <input
            id="integration-token"
            className={`${controlStyles.input} ${controlStyles.mono}`}
            type="password"
            value={token}
            maxLength={2000}
            placeholder={keepHint ?? service.token.placeholder}
            spellCheck={false}
            onChange={(e) => setToken(e.target.value)}
          />
        </Field>
        <Field label="Nom de la connexion (facultatif)" htmlFor="integration-name">
          <input
            id="integration-name"
            className={controlStyles.input}
            value={name}
            maxLength={LIMITS.name}
            placeholder={`${service.name} · …`}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
      </div>

      {insecure && (
        <p className={styles.warning} role="note">
          <Icon name="alert" size={14} strokeWidth={2.2} />
          Adresse en http : la clé d’API circulera en clair sur le réseau. Préférez https si le serveur le
          permet.
        </p>
      )}

      <div className={styles.help}>
        <b>
          Où trouver {kind === 'gemini' ? 'la clé' : kind === 'trello' ? 'la clé et le jeton' : 'le jeton'} ?
        </b>
        <ol>
          {service.steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
        <div className={styles.helpActions}>
          {page && (
            <Button icon="external" onClick={() => openExternal(page.url)}>
              {page.label}
            </Button>
          )}
          {kind === 'trello' && (
            <Button
              icon="key"
              disabled={!/^\S{8,}$/.test(key.trim())}
              title={key.trim() ? undefined : 'Saisissez d’abord la clé d’API'}
              onClick={() => openExternal(trelloAuthorizeUrl(key))}
            >
              Obtenir un jeton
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
          {busy ? 'Test de la connexion…' : 'Tester et enregistrer'}
        </Button>
      </div>
    </form>
  );
}
