import type { ReactNode } from 'react';
import { SITE_NAME, YEAR } from '@/lib/site';
import styles from './SiteFooter.module.css';

export function SiteFooter({ children }: { children?: ReactNode }) {
  return (
    <footer className={styles.footer}>
      <div className={`container ${styles.inner}`}>
        <span>
          © {YEAR} {SITE_NAME}
        </span>
        {children}
      </div>
    </footer>
  );
}
