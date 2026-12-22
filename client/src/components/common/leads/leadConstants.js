import { FiAlignLeft, FiMail, FiMapPin, FiMessageCircle, FiPhone, FiUsers } from 'react-icons/fi';

// Frontend view of the server's vocabulary (server/utils/leadConstants.js is the authority; ids must match).

export const STAGES = [
    { id: 'new', label: 'New', dot: 'bg-(--cms-brand)' },
    { id: 'contacted', label: 'Contacted', dot: 'bg-(--cms-muted)' },
    { id: 'qualified', label: 'Qualified', dot: 'bg-(--cms-paid)' },
    { id: 'site_visit', label: 'Site Visit', dot: 'bg-amber-500' },
    { id: 'proposal_sent', label: 'Proposal Sent', dot: 'bg-orange-500' },
    { id: 'negotiation', label: 'Negotiation', dot: 'bg-fuchsia-500' },
    { id: 'won', label: 'Won · Convert', dot: 'bg-emerald-500' },
    { id: 'lost', label: 'Lost', dot: 'bg-rose-500' },
];
export const ACTIVE_STAGE_IDS = STAGES.slice(0, 6).map((stage) => stage.id);
export const stageById = (id) => STAGES.find((stage) => stage.id === id);
export const stageLabel = (id) => stageById(id)?.label ?? id;
export const isClosedStage = (id) => id === 'won' || id === 'lost';

export const ACTIVITY_TYPES = [
    { id: 'call', label: 'Call', icon: FiPhone, placeholder: 'What did you discuss?' },
    { id: 'whatsapp', label: 'WhatsApp', icon: FiMessageCircle, placeholder: 'Summarize your conversation.' },
    { id: 'email', label: 'Email', icon: FiMail, placeholder: 'Record the email discussion.' },
    { id: 'meeting', label: 'Meeting', icon: FiUsers, placeholder: 'Meeting notes and outcomes.' },
    { id: 'site_visit', label: 'Site Visit', icon: FiMapPin, placeholder: 'Site visit notes — plot size, access, soil, requirements.' },
    { id: 'note', label: 'Note', icon: FiAlignLeft, placeholder: 'Add a note about this lead.' },
];

// Used until the server's /leads/options answer arrives, and as the Add Lead defaults.
export const SOURCES = ['Walk-in', 'Website', 'Referral', 'Social Media', 'Web Enquiry'];
export const PRIORITIES = ['High', 'Medium', 'Low'];

// Business timezone: follow-ups are entered and shown in this zone, independent of the browser's zone.
// It matches the server's BUSINESS_TIME_ZONE default. India has no daylight saving, so the offset is fixed.
export const BUSINESS_TIME_ZONE = 'Asia/Kolkata';
export const BUSINESS_UTC_OFFSET = '+05:30';
export const DEFAULT_FOLLOW_UP_TIME = '09:00';
