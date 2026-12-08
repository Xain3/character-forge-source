import {Component, Suspense, type ReactNode} from 'react';
import {useTranslation} from 'react-i18next';
import diagnosticsI18n from '../i18n/diagnosticsI18n';

class ViewErrorBoundary extends Component<
  {children: ReactNode; fallback: ReactNode},
  {failed: boolean}
> {
  state = {failed: false};

  static getDerivedStateFromError() {
    return {failed: true};
  }

  componentDidCatch(error: unknown) {
    console.error(diagnosticsI18n.t('lazyViewFailed'), error);
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

export function LazyViewBoundary({
  children,
  onDismiss,
}: {
  children: ReactNode;
  onDismiss: () => void;
}) {
  const {t} = useTranslation();
  return (
    <ViewErrorBoundary
      fallback={
        <div role="alert" className="settings-info">
          <p>{t('common.viewLoadFailed')}</p>
          <p>{t('common.viewLoadRecovery')}</p>
          <div className="actions">
            <button type="button" onClick={onDismiss}>
              {t('common.closeView')}
            </button>
            <button type="button" onClick={() => window.location.reload()}>
              {t('common.reloadPage')}
            </button>
          </div>
        </div>
      }
    >
      <Suspense fallback={<p role="status">{t('common.loading')}</p>}>{children}</Suspense>
    </ViewErrorBoundary>
  );
}
