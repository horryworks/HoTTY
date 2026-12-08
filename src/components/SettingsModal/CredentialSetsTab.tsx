import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Dialog } from '../Dialog/Dialog';
import { ConfirmModal } from '../ConfirmModal/ConfirmModal';
import { useHostManager } from '../../hooks/useHostManager';
import {
  addCredentialSet,
  countCredentialSetUsers,
  deleteCredentialSet,
  detachCredentialSet,
  resolveCredentialSet,
  resolveCredentialSetUsernames,
  updateCredentialSet,
  useCredentialSets,
} from '../../hooks/useCredentialSets';
import type { CredentialSet } from '../../types/appTypes';
import './CredentialSetsTab.css';

interface EditState {
  /** null = a new set. */
  id: string | null;
  name: string;
  username: string;
  password: string;
  enablePassword: string;
}

const BLANK: EditState = { id: null, name: '', username: '', password: '', enablePassword: '' };

/**
 * Settings → Credentials (ADR-027): the named logins hosts can point at.
 * Changing one here changes it for every host that uses it.
 */
export function CredentialSetsTab() {
  const { t } = useTranslation();
  const sets = useCredentialSets();
  const hostManager = useHostManager();

  const [usernames, setUsernames] = useState<Record<string, string>>({});
  const [edit, setEdit] = useState<EditState | null>(null);
  const [loadingEdit, setLoadingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<CredentialSet | null>(null);

  // Usernames are stored encrypted; decrypt them for the list in one batch.
  useEffect(() => {
    let alive = true;
    void resolveCredentialSetUsernames(sets).then((map) => {
      if (alive) setUsernames(map);
    });
    return () => {
      alive = false;
    };
  }, [sets]);

  const usage = useMemo(() => {
    const out: Record<string, number> = {};
    for (const s of sets) out[s.id] = countCredentialSetUsers(hostManager.tree, s.id);
    return out;
  }, [sets, hostManager.tree]);

  const editSeqRef = useRef(0);
  const closeEdit = () => {
    editSeqRef.current++;
    setLoadingEdit(false);
    setEdit(null);
  };
  const openEdit = async (set: CredentialSet) => {
    const seq = ++editSeqRef.current;
    setEditError(null);
    setLoadingEdit(true);
    setEdit({ ...BLANK, id: set.id, name: set.name });
    const r = await resolveCredentialSet(set.id);
    // Fill in only the dialog this call opened. Closed or replaced meanwhile,
    // it is left alone: a late answer used to reopen a cancelled dialog with
    // the password filled in, or unlock another set's form before its own
    // decrypt was back (blank fields that Save would then write).
    if (seq !== editSeqRef.current) return;
    setLoadingEdit(false);
    if (r.kind !== 'ok') {
      setEditError(t('settings.credentials.decryptFailed'));
      return;
    }
    setEdit({
      id: set.id,
      name: set.name,
      username: r.username,
      password: r.password,
      enablePassword: r.enablePassword,
    });
  };

  const trimmedName = edit?.name.trim() ?? '';
  const nameTaken =
    edit !== null &&
    trimmedName !== '' &&
    sets.some((s) => s.id !== edit.id && s.name.trim().toLowerCase() === trimmedName.toLowerCase());
  const canSave = edit !== null && trimmedName !== '' && !nameTaken && !loadingEdit && editError === null;

  const handleSave = () => {
    if (!edit || !canSave) return;
    const input = {
      name: edit.name,
      username: edit.username,
      password: edit.password,
      enablePassword: edit.enablePassword,
    };
    if (edit.id) updateCredentialSet(edit.id, input);
    else addCredentialSet(input);
    closeEdit();
  };

  const handleDelete = async () => {
    const set = pendingDelete;
    setPendingDelete(null);
    if (!set) return;
    const detached = detachCredentialSet(hostManager.tree, set.id);
    if (detached !== hostManager.tree) await hostManager.saveTree(detached);
    deleteCredentialSet(set.id);
  };

  return (
    <>
      <div className="settings-card">
        <div className="cred-sets-head">
          <h3 className="settings-section-title settings-section-title--first">
            {t('settings.credentials.section')}
          </h3>
          <button
            type="button"
            className="settings-button"
            onClick={() => {
              setEditError(null);
              setEdit({ ...BLANK });
            }}
          >
            {t('settings.credentials.add')}
          </button>
        </div>

        {sets.length === 0 && <p className="settings-help-text">{t('settings.credentials.empty')}</p>}

        {sets.length > 0 && (
          <ul className="cred-sets-list">
            {sets.map((set) => (
              <li key={set.id} className="cred-sets-item">
                <div className="cred-sets-item-main">
                  <span className="cred-sets-name">{set.name}</span>
                  <span className="cred-sets-user">{usernames[set.id] ?? ''}</span>
                  {set.enablePassword && <span className="cred-sets-badge">{t('settings.credentials.enableBadge')}</span>}
                  <span className="cred-sets-usage">
                    {t('settings.credentials.usedBy', { count: usage[set.id] ?? 0 })}
                  </span>
                </div>
                <div className="cred-sets-item-actions">
                  <button type="button" className="settings-button" onClick={() => void openEdit(set)}>
                    {t('common.edit')}
                  </button>
                  <button
                    type="button"
                    className="settings-button cred-sets-delete"
                    onClick={() => setPendingDelete(set)}
                  >
                    {t('common.delete')}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <Dialog
        open={edit !== null}
        onClose={closeEdit}
        title={edit?.id ? t('settings.credentials.editTitle') : t('settings.credentials.addTitle')}
        width={400}
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={closeEdit}>
              {t('common.cancel')}
            </button>
            <button type="button" className="btn-primary" onClick={handleSave} disabled={!canSave}>
              {t('common.save')}
            </button>
          </>
        }
      >
        {edit !== null && (
          <form
            className="cred-sets-form"
            onSubmit={(e) => {
              e.preventDefault();
              handleSave();
            }}
          >
            <fieldset disabled={loadingEdit}>
              <div className="cred-sets-field">
                <label htmlFor="cred-set-name">{t('settings.credentials.nameLabel')}</label>
                <input
                  id="cred-set-name"
                  type="text"
                  value={edit.name}
                  onChange={(e) => setEdit({ ...edit, name: e.target.value })}
                  autoComplete="off"
                  autoFocus
                />
                {nameTaken && <p className="cred-sets-field-error">{t('settings.credentials.nameTaken')}</p>}
              </div>
              <div className="cred-sets-field">
                <label htmlFor="cred-set-user">{t('sessionDialog.usernameLabel')}</label>
                <input
                  id="cred-set-user"
                  type="text"
                  value={edit.username}
                  onChange={(e) => setEdit({ ...edit, username: e.target.value })}
                  autoComplete="off"
                />
              </div>
              <div className="cred-sets-field">
                <label htmlFor="cred-set-pass">{t('sessionDialog.passwordLabel')}</label>
                <input
                  id="cred-set-pass"
                  type="password"
                  value={edit.password}
                  onChange={(e) => setEdit({ ...edit, password: e.target.value })}
                  autoComplete="new-password"
                />
              </div>
              <div className="cred-sets-field">
                <label htmlFor="cred-set-enable">{t('sessionDialog.enablePasswordLabel')}</label>
                <input
                  id="cred-set-enable"
                  type="password"
                  value={edit.enablePassword}
                  onChange={(e) => setEdit({ ...edit, enablePassword: e.target.value })}
                  autoComplete="new-password"
                />
              </div>
              {editError !== null && <p className="cred-sets-field-error">{editError}</p>}
              {/* Enter submits; the visible buttons live in the footer. */}
              <button type="submit" hidden />
            </fieldset>
          </form>
        )}
      </Dialog>

      {pendingDelete !== null && (
        <ConfirmModal
          title={t('settings.credentials.deleteTitle')}
          message={
            (usage[pendingDelete.id] ?? 0) > 0
              ? t('settings.credentials.deleteInUse', {
                  name: pendingDelete.name,
                  count: usage[pendingDelete.id] ?? 0,
                })
              : t('settings.credentials.deleteUnused', { name: pendingDelete.name })
          }
          confirmLabel={t('common.delete')}
          onConfirm={() => void handleDelete()}
          onCancel={() => setPendingDelete(null)}
        />
      )}
    </>
  );
}
