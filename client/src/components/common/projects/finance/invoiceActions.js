import { saveBlob, openBlob } from '../projectDownload';
import { financeApi } from './financeApi';

export const downloadInvoice = async (invoice) => saveBlob(await financeApi.invoicePdf(invoice.id), `${invoice.invoice_no ?? `draft-${invoice.id}`}.pdf`);
export const viewInvoice = async (invoice) => openBlob(await financeApi.invoicePdf(invoice.id));

/** Prints the invoice PDF through a hidden frame (nothing is uploaded or made public). */
export async function printInvoice(invoice) {
    const url = URL.createObjectURL(await financeApi.invoicePdf(invoice.id));
    const frame = document.createElement('iframe');
    frame.style.cssText = 'position:fixed;width:0;height:0;border:0;visibility:hidden';
    frame.src = url;
    frame.onload = () => { try { frame.contentWindow.focus(); frame.contentWindow.print(); } catch { openBlob(new Blob()); } setTimeout(() => { frame.remove(); URL.revokeObjectURL(url); }, 60000); };
    document.body.appendChild(frame);
}

/** Opens WhatsApp with a prepared message. Opening WhatsApp does not send anything. */
export async function shareWhatsapp(invoice) {
    const { url } = await financeApi.whatsapp(invoice.id);
    window.open(url, '_blank', 'noopener');
}
