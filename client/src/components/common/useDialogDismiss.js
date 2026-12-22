import { useEffect, useRef } from 'react';

// Open dialogs, newest last. Only the top-most dialog reacts to Escape.
const openDialogs = [];

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const syncShell = () => {
    const shell = document.querySelector('.cms-shell');
    if (!shell) return;
    if (openDialogs.length) shell.setAttribute('data-dialog-open', '');
    else shell.removeAttribute('data-dialog-open');
};

/**
 * Accessible dismissal for an existing `.cms-overlay` dialog.
 * Escape calls the dialog's own close handler, focus moves into the dialog
 * and is kept there while it is open, it returns to the trigger on close,
 * and the page behind stops scrolling. The dialog's state stays where it is.
 */
export function useDialogDismiss(open, onClose) {
    const closeRef = useRef(onClose);

    useEffect(() => {
        closeRef.current = onClose;
    });

    useEffect(() => {
        if (!open) return undefined;

        const entry = { dialog: null };
        const trigger = document.activeElement;
        openDialogs.push(entry);
        syncShell();

        const frame = requestAnimationFrame(() => {
            const dialogs = document.querySelectorAll('.cms-overlay [role="dialog"]');
            const dialog = dialogs[dialogs.length - 1];
            if (!dialog) return;
            entry.dialog = dialog;
            if (!dialog.contains(document.activeElement)) {
                if (!dialog.hasAttribute('tabindex')) dialog.setAttribute('tabindex', '-1');
                dialog.focus({ preventScroll: true });
            }
        });

        const onKeyDown = (event) => {
            if (openDialogs[openDialogs.length - 1] !== entry) return;
            if (event.key === 'Escape' && !event.defaultPrevented) {
                event.preventDefault();
                closeRef.current?.();
                return;
            }
            if (event.key !== 'Tab' || !entry.dialog) return;
            const focusable = [...entry.dialog.querySelectorAll(FOCUSABLE)].filter((el) => el.offsetParent !== null);
            if (!focusable.length) return;
            const first = focusable[0];
            const last = focusable[focusable.length - 1];
            if (event.shiftKey && (document.activeElement === first || document.activeElement === entry.dialog)) {
                event.preventDefault();
                last.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault();
                first.focus();
            }
        };

        document.addEventListener('keydown', onKeyDown);
        return () => {
            cancelAnimationFrame(frame);
            document.removeEventListener('keydown', onKeyDown);
            const index = openDialogs.indexOf(entry);
            if (index !== -1) openDialogs.splice(index, 1);
            syncShell();
            if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
        };
    }, [open]);
}
