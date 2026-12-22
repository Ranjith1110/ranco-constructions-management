// Tabs whose modules arrive in later phases. They keep their place in the navigation but show no invented data.
const ProjectDeferredCom = ({ title, restricted = false }) => (
    <div className="cms-panel flex flex-col items-center gap-1 px-4 py-12 text-center">
        <h3 className="text-base font-semibold text-(--cms-ink)">{title}</h3>
        <p className="text-[13px] font-medium text-(--cms-muted)">{restricted ? 'Your role does not include access to this section.' : 'This section is not available yet. It will be connected in a later phase.'}</p>
    </div>
);

export default ProjectDeferredCom;
