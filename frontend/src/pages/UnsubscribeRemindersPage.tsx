import { CheckCircle2, AlertCircle } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Button } from '../components/ui/Button';
import { useI18n } from '../i18n/I18nProvider';
import { unsubscribeEmailRemindersApi } from '../lib/studyApi';

/**
 * Pagina pubblica per la disattivazione con un solo tocco dei promemoria via email (F-57).
 */
export function UnsubscribeRemindersPage() {
  const [searchParams] = useSearchParams();
  const { t } = useI18n();
  const token = searchParams.get('token') ?? '';
  const ranRef = useRef(false);

  const [status, setStatus] = useState<'loading' | 'success' | 'error'>(
    token ? 'loading' : 'error'
  );

  useEffect(() => {
    if (!token || ranRef.current) {
      return;
    }
    ranRef.current = true;
    unsubscribeEmailRemindersApi(token)
      .then((ok) => setStatus(ok ? 'success' : 'error'))
      .catch(() => setStatus('error'));
  }, [token]);

  return (
    <main className="min-h-screen bg-paper text-text flex items-center justify-center p-6">
      <section className="w-full max-w-[440px] p-6 bg-surface border border-border rounded-xl shadow-card flex flex-col items-center text-center gap-4">
        {status === 'loading' && (
          <p className="m-0 text-base text-text-muted">{t('states.loading')}</p>
        )}

        {status === 'success' && (
          <>
            <CheckCircle2 size={40} strokeWidth={1.8} className="text-success" aria-hidden="true" />
            <h1 className="m-0 font-reading text-2xl font-semibold text-text">
              {t('reminders.unsubscribedTitle')}
            </h1>
            <p className="m-0 text-base-sm text-text-muted leading-relaxed">
              {t('reminders.unsubscribedDescription')}
            </p>
          </>
        )}

        {status === 'error' && (
          <>
            <AlertCircle size={40} strokeWidth={1.8} className="text-danger" aria-hidden="true" />
            <h1 className="m-0 font-reading text-2xl font-semibold text-text">
              {t('reminders.unsubscribeErrorTitle')}
            </h1>
            <p className="m-0 text-base-sm text-text-muted leading-relaxed">
              {t('reminders.unsubscribeErrorDescription')}
            </p>
          </>
        )}

        <Button variant="primary" asChild className="w-full">
          <Link to="/study" className="no-underline">
            {t('review.backToStudy')}
          </Link>
        </Button>
      </section>
    </main>
  );
}
