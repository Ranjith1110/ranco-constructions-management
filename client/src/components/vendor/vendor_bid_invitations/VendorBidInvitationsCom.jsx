import { useState } from 'react';
import { FiChevronDown, FiMail, FiSearch } from 'react-icons/fi';
import { toLabel } from '../../common/formatLabel';

const invitations = [
    {
        id: 'BID-001',
        project: 'School construction',
        title: 'Cement and steel supply',
        dueDate: '2026-12-08',
        status: 'Open',
        scope: 'Supply cement and reinforcement steel for the foundation phase.',
    },
    {
        id: 'BID-002',
        project: 'Villa Construction',
        title: 'Brick and aggregate supply',
        dueDate: '2026-12-12',
        status: 'Open',
        scope: 'Supply bricks and aggregates for the masonry phase.',
    },
    {
        id: 'BID-003',
        project: 'School construction',
        title: 'Equipment rental',
        dueDate: '2026-11-20',
        status: 'Closed',
        scope: 'Provide a concrete mixer and compaction equipment for site work.',
    },
];

const statusStyles = {
    Open: 'bg-(--cms-success-bg) text-(--cms-success)',
    Closed: 'bg-(--cms-hover) text-(--cms-ink-2)',
};

const VendorBidInvitationsCom = () => {
    const [query, setQuery] = useState('');
    const [status, setStatus] = useState('All');
    const search = query.trim().toLowerCase();

    const filteredInvitations = invitations.filter((invitation) => {
        const matchesStatus = status === 'All' || invitation.status === status;
        const matchesSearch = [invitation.id, invitation.project, invitation.title]
            .some((value) => value.toLowerCase().includes(search));
        return matchesStatus && matchesSearch;
    });

    return (
        <div className="cms-page flex w-full flex-col">
            <h1 className="flex items-center gap-3 text-(--cms-ink)">
                <FiMail className="shrink-0 text-(--cms-accent-text)" aria-hidden="true" />
                Bid Invitations
            </h1>

            <section aria-label="Bid invitations" className="cms-panel overflow-hidden">
                <div className="flex flex-col gap-3 border-b border-(--cms-line) p-4 sm:flex-row">
                    <label className="flex min-w-0 items-center gap-2 rounded-lg border border-(--cms-line) px-3 py-2.5 shadow-sm focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/20 sm:w-72">
                        <FiSearch className="shrink-0 text-(--cms-muted)" aria-hidden="true" />
                        <span className="sr-only">Search bid invitations</span>
                        <input
                            type="search"
                            value={query}
                            onChange={(event) => setQuery(event.target.value)}
                            placeholder="Search invitations…"
                            className="w-full min-w-0 bg-transparent text-sm text-(--cms-ink-2) outline-none"
                        />
                    </label>
                    <label className="flex items-center gap-2 rounded-lg border border-(--cms-line) px-3 py-2.5 text-sm text-(--cms-ink-2) shadow-sm focus-within:border-primary">
                        <span className="text-xs font-semibold">Status</span>
                        <select value={status} onChange={(event) => setStatus(event.target.value)} className="cms-surface w-full outline-none sm:w-auto">
                            <option value="All">All statuses</option>
                            <option value="Open">Open</option>
                            <option value="Closed">Closed</option>
                        </select>
                    </label>
                </div>

                <div className="overflow-x-auto">
                    <table className="cms-table-cards w-full min-w-[36rem] text-left text-sm">
                        <thead className="bg-(--cms-subtle) text-xs font-semibold text-(--cms-muted)">
                            <tr>
                                <th scope="col" className="px-4 py-3">Invitation</th>
                                <th scope="col" className="px-4 py-3">Project</th>
                                <th scope="col" className="px-4 py-3">Due date</th>
                                <th scope="col" className="px-4 py-3">Status</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-(--cms-line) text-(--cms-ink-2)">
                            {filteredInvitations.map((invitation) => (
                                <tr key={invitation.id} className="align-top">
                                    <td data-label="Invitation" className="px-4 py-3">
                                        <details className="group">
                                            <summary className="flex cursor-pointer list-none items-center gap-2 font-semibold text-(--cms-accent-text)">
                                                <FiChevronDown className="shrink-0 transition-transform group-open:rotate-180" aria-hidden="true" />
                                                {invitation.title}
                                            </summary>
                                            <p className="mt-2 max-w-sm text-xs leading-relaxed">{invitation.scope}</p>
                                        </details>
                                    </td>
                                    <td data-label="Project" className="px-4 py-3">{invitation.project}</td>
                                    <td data-label="Due date" className="whitespace-nowrap px-4 py-3 tabular-nums">
                                        <time dateTime={invitation.dueDate}>{invitation.dueDate}</time>
                                    </td>
                                    <td data-label="Status" className="px-4 py-3">
                                        <span className={`rounded-md px-2 py-1 text-xs font-semibold ${statusStyles[invitation.status]}`}>
                                            {toLabel(invitation.status)}
                                        </span>
                                    </td>
                                </tr>
                            ))}
                            {filteredInvitations.length === 0 && (
                                <tr>
                                    <td colSpan={4} className="px-4 py-10 text-center text-sm text-(--cms-muted)">
                                        No invitations match your filters.
                                    </td>
                                </tr>
                            )}
                        </tbody>
                    </table>
                </div>
            </section>
        </div>
    );
};

export default VendorBidInvitationsCom;
