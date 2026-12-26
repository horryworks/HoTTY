import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { tauriService } from '../../services/tauriService';
import { ThirdPartyLicensesModal } from '../ThirdPartyLicensesModal/ThirdPartyLicensesModal';
import hottyLogo from '../../assets/hotty-logo.svg';

export function AboutTab() {
  const [version, setVersion] = useState('');
  const [licensesOpen, setLicensesOpen] = useState(false);
  const { t } = useTranslation();

  useEffect(() => {
    tauriService.getAppVersion().then(setVersion);
  }, []);

  const handleLink = (e: React.MouseEvent, url: string) => {
    e.preventDefault();
    tauriService.openExternal(url);
  };

  return (
    <div className="about-content">
      <img
        src={hottyLogo}
        alt={t('settings.about.logoAlt')}
        width="64"
        height="64"
        style={{ marginBottom: '16px' }}
      />
      <h2 style={{ margin: '0 0 8px 0' }}>HoTTY</h2>
      <p style={{ color: 'var(--text-secondary)', margin: '0 0 16px 0' }}>
        {t('settings.about.version', { version })}
      </p>

      <p style={{ fontWeight: 'bold', margin: '0 0 8px 0' }}>
        {t('settings.about.author')}
      </p>

      <p style={{ margin: '0 0 16px 0' }}>
        <a
          href="https://hotty.yagra.dev/"
          className="about-link"
          onClick={(e) =>
            handleLink(e, 'https://hotty.yagra.dev/')
          }
        >
          https://hotty.yagra.dev/
        </a>
      </p>

      <p style={{ color: 'var(--text-secondary)', margin: '0 0 24px 0' }}>
        {t('settings.about.descriptionLine1')}
        <br />
        {t('settings.about.descriptionLine2')}
      </p>

      <p
        style={{
          color: 'var(--text-tertiary)',
          margin: '0 0 8px 0',
          lineHeight: '1.4',
        }}
      >
        {t('settings.about.licenseLine1')}
        <br />
        {t('settings.about.licenseLine2')}
      </p>

      <p style={{ margin: '16px 0 0 0' }}>
        <a
          href="https://www.gnu.org/licenses/gpl-3.0.html"
          className="about-link"
          onClick={(e) =>
            handleLink(e, 'https://www.gnu.org/licenses/gpl-3.0.html')
          }
        >
          {t('settings.about.viewLicense')}
        </a>
      </p>

      <p style={{ margin: '8px 0 0 0' }}>
        <a
          href="#"
          className="about-link"
          onClick={(e) => {
            e.preventDefault();
            setLicensesOpen(true);
          }}
        >
          {t('settings.about.thirdPartyLicenses')}
        </a>
      </p>

      {licensesOpen && (
        <ThirdPartyLicensesModal onClose={() => setLicensesOpen(false)} />
      )}
    </div>
  );
}
