const DashboardCard = ({ title, subtitle, children, headerRight, className = '' }) => (
    <section className={`cms-panel cms-dashboard-card ${className}`}>
        <div className="cms-dashboard-card-header">
            <div className="min-w-0">
                <h3>{title}</h3>
                {subtitle && <p className="mt-0.5 text-[12.5px] text-(--cms-muted)">{subtitle}</p>}
            </div>
            {headerRight}
        </div>
        <div className="cms-dashboard-card-body">{children}</div>
    </section>
);

export default DashboardCard;
