import { FiAlignLeft, FiMail, FiMapPin, FiMessageCircle, FiPhone, FiUsers } from 'react-icons/fi';
import { tr } from '../../../i18n';

// Frontend view of the server's vocabulary (server/utils/leadConstants.js is the authority; ids must match).

export const STAGES = [
    { id: 'new', get label() { return tr('leads:leadConstants.new'); }, dot: 'bg-(--cms-brand)' },
    { id: 'contacted', get label() { return tr('leads:leadConstants.contacted'); }, dot: 'bg-(--cms-muted)' },
    { id: 'qualified', get label() { return tr('leads:leadConstants.qualified'); }, dot: 'bg-(--cms-paid)' },
    { id: 'site_visit', get label() { return tr('leads:leadConstants.siteVisit'); }, dot: 'bg-amber-500' },
    { id: 'proposal_sent', get label() { return tr('leads:leadConstants.proposalSent'); }, dot: 'bg-orange-500' },
    { id: 'negotiation', get label() { return tr('leads:leadConstants.negotiation'); }, dot: 'bg-fuchsia-500' },
    { id: 'won', get label() { return tr('common:shared.wonConvert'); }, dot: 'bg-emerald-500' },
    { id: 'lost', get label() { return tr('common:shared.lost'); }, dot: 'bg-rose-500' },
];
export const ACTIVE_STAGE_IDS = STAGES.slice(0, 6).map((stage) => stage.id);
export const stageById = (id) => STAGES.find((stage) => stage.id === id);
export const stageLabel = (id) => stageById(id)?.label ?? id;
export const isClosedStage = (id) => id === 'won' || id === 'lost';

export const ACTIVITY_TYPES = [
    { id: 'call', get label() { return tr('common:shared.call'); }, icon: FiPhone, get placeholder() { return tr('leads:leadConstants.whatDidYouDiscuss'); } },
    { id: 'whatsapp', get label() { return tr('common:shared.whatsapp'); }, icon: FiMessageCircle, get placeholder() { return tr('leads:leadConstants.summarizeYourConversation'); } },
    { id: 'email', get label() { return tr('common:shared.email'); }, icon: FiMail, get placeholder() { return tr('leads:leadConstants.recordTheEmailDiscussion'); } },
    { id: 'meeting', get label() { return tr('leads:leadConstants.meeting'); }, icon: FiUsers, get placeholder() { return tr('leads:leadConstants.meetingNotesAndOutcomes'); } },
    { id: 'site_visit', get label() { return tr('leads:leadConstants.siteVisit'); }, icon: FiMapPin, get placeholder() { return tr('leads:leadConstants.siteVisitNotesPlotSize'); } },
    { id: 'note', get label() { return tr('leads:leadConstants.note'); }, icon: FiAlignLeft, get placeholder() { return tr('leads:leadConstants.addANoteAboutThis'); } },
];

// Used until the server's /leads/options answer arrives, and as the Add Lead defaults.
export const SOURCES = ['Walk-in', 'Website', 'Referral', 'Social Media', 'Web Enquiry'];
export const PRIORITIES = ['High', 'Medium', 'Low'];

// Business timezone: follow-ups are entered and shown in this zone, independent of the browser's zone.
// It matches the server's BUSINESS_TIME_ZONE default. India has no daylight saving, so the offset is fixed.
export const BUSINESS_TIME_ZONE = 'Asia/Kolkata';
export const BUSINESS_UTC_OFFSET = '+05:30';
export const DEFAULT_FOLLOW_UP_TIME = '09:00';
