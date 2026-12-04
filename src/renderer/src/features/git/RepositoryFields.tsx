// Choix du dépôt pour « Initialiser Git » (fiche du projet) et la création d'un projet : sur le compte GitHub
// ou GitLab relié, ou local seulement ; nom et visibilité du dépôt distant.
import {
  GIT_HOST_NAMES,
  REPOSITORY_NAME_MAX,
  repositoryNameFrom,
  repositoryNameProblem,
  type GitHost,
  type GitHostAccount,
  type RepositoryRequest,
  type RepositoryVisibility,
} from '../../../../shared/gitHosting';
import { Field, Segmented, controlStyles } from '../../ui/controls';
import styles from './Git.module.css';

/** Demande proposée : le premier compte relié (sinon local), nom tiré du dossier, dépôt privé. */
export function defaultRepositoryRequest(
  accounts: readonly GitHostAccount[],
  base: string,
): RepositoryRequest {
  return { host: accounts[0]?.kind ?? 'local', name: repositoryNameFrom(base), visibility: 'private' };
}

/** Ce qui empêche de créer ce dépôt ; null s'il convient (un dépôt local n'a pas de nom). */
export function repositoryRequestProblem(request: RepositoryRequest): string | null {
  return request.host === 'local' ? null : repositoryNameProblem(request.name);
}

export function RepositoryFields({
  idPrefix,
  accounts,
  allowLocal,
  value,
  onChange,
}: {
  idPrefix: string;
  accounts: readonly GitHostAccount[];
  /** false : publier un dépôt local existant (GitHub ou GitLab seulement). */
  allowLocal: boolean;
  value: RepositoryRequest;
  onChange: (next: RepositoryRequest) => void;
}) {
  const account = value.host === 'local' ? null : (accounts.find((a) => a.kind === value.host) ?? null);
  const problem = account ? repositoryNameProblem(value.name) : null;
  const options: { value: GitHost | 'local'; label: string }[] = [
    ...accounts.map((a) => ({ value: a.kind, label: GIT_HOST_NAMES[a.kind] })),
    ...(allowLocal ? [{ value: 'local' as const, label: 'Local' }] : []),
  ];

  return (
    <div className={styles.fields} data-testid="repository-fields">
      {options.length > 1 && (
        <Field label="Où créer le dépôt ?">
          <Segmented
            label="Où créer le dépôt"
            options={options}
            value={value.host}
            onChange={(host) => onChange({ ...value, host })}
          />
        </Field>
      )}
      {account ? (
        <>
          <Field
            label={`Nom du dépôt sur ${GIT_HOST_NAMES[account.kind]}`}
            htmlFor={`${idPrefix}-repo-name`}
            error={problem}
          >
            <input
              id={`${idPrefix}-repo-name`}
              className={`${controlStyles.input} ${controlStyles.mono}`}
              value={value.name}
              maxLength={REPOSITORY_NAME_MAX}
              spellCheck={false}
              aria-invalid={problem ? true : undefined}
              onChange={(e) => onChange({ ...value, name: e.target.value })}
            />
          </Field>
          <Field label="Visibilité">
            <Segmented<RepositoryVisibility>
              label="Visibilité du dépôt"
              options={[
                { value: 'private', label: 'Privé' },
                { value: 'public', label: 'Public' },
              ]}
              value={value.visibility}
              onChange={(visibility) => onChange({ ...value, visibility })}
            />
          </Field>
          <p className={styles.note}>
            {value.visibility === 'private'
              ? 'Visible par vous seul et les personnes que vous invitez. '
              : 'Visible par tout le monde. '}
            Créé vide sur le compte <b>{account.login}</b>, puis relié au dossier comme « origin ». Nucléus ne
            fait ni commit ni envoi : le premier envoi (git push) vous revient.
          </p>
          {account.status === 'error' && (
            <p className={styles.warning} role="note">
              La dernière vérification de ce compte a échoué : testez-le dans Réglages › Intégrations.
            </p>
          )}
        </>
      ) : (
        <p className={styles.note}>Lance « git init » dans le dossier : sans commit ni dépôt distant.</p>
      )}
    </div>
  );
}
