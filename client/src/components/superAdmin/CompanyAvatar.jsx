import { useEffect, useState } from 'react';
import { companyApi } from './superAdminApi';

/** A company's logo at list size, or its initials when it has none (or it cannot be loaded). */
const CompanyAvatar = ({ company }) => {
    const [url, setUrl] = useState(null);
    useEffect(() => {
        if (!company.has_logo) return undefined;
        const controller = new AbortController();
        let next = '';
        companyApi.logo(company.id, controller.signal)
            .then((blob) => { next = URL.createObjectURL(blob); setUrl(next); })
            .catch(() => { /* the initials stay */ });
        return () => { controller.abort(); setUrl(null); if (next) URL.revokeObjectURL(next); };
    }, [company.id, company.has_logo, company.version]);
    const initials = company.name.split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
    return url
        ? <img src={url} alt="" className="h-7 w-7 shrink-0 rounded-md border border-(--cms-line) bg-white object-contain" />
        : <span aria-hidden="true" className="grid h-7 w-7 shrink-0 place-items-center rounded-md border border-(--cms-line) bg-(--cms-soft) text-[11px] font-bold text-(--cms-ink)">{initials}</span>;
};

export default CompanyAvatar;
