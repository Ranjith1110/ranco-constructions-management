import { useEffect, useState } from 'react';
import { FiArrowLeft } from 'react-icons/fi';
import { useNavigate, useParams } from 'react-router-dom';
import { useRolePath } from '../roleContext';
import ProjectForm from './ProjectForm';
import { projectApi } from './projectApi';
import { messageOf } from './projectHooks';
import { ErrorNotice } from './projectUi';
import { tr, useLanguage } from '../../../i18n';

const EditProjectCom = () => {
    useLanguage();
    const navigate = useNavigate();
    const rolePath = useRolePath();
    const { id } = useParams();
    const [state, setState] = useState({ project: null, options: null, can_manage: false });
    const [loadError, setLoadError] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');

    useEffect(() => {
        const controller = new AbortController();
        Promise.all([projectApi.get(id, controller.signal), projectApi.options(controller.signal)]).then(
            ([detail, options]) => setState({ project: detail.project, options, can_manage: detail.can_manage }),
            (err) => err.name !== 'AbortError' && setLoadError(messageOf(err)),
        );
        return () => controller.abort();
    }, [id]);

    const back = () => navigate(rolePath(`/projects/${id}`));
    const submit = async (body) => {
        setBusy(true);
        setError('');
        try {
            await projectApi.update(id, { ...body, version: state.project.version });
            back();
        } catch (err) {
            setError(messageOf(err));
            setBusy(false);
        }
    };

    return (
        <div className="cms-page flex w-full flex-col">
            <div className="cms-feature-header flex flex-col gap-2">
                <button onClick={back} className="mb-2 flex w-max items-center gap-2 text-xs font-semibold text-(--cms-muted) hover:text-(--cms-accent-text) transition-colors">
                    <FiArrowLeft size={12} className="rtl:-scale-x-100" /> {tr('common:shared.backToProject')}
                </button>
                <h1 className="text-(--cms-ink)">{tr('projects:EditProjectCom.editProject')}</h1>
            </div>
            {loadError && <ErrorNotice message={loadError} />}
            {!state.project && !loadError && <p className="text-[13px] font-medium text-(--cms-muted)" role="status">{tr('common:shared.loading')}</p>}
            {state.project && !state.can_manage && <ErrorNotice message={tr('projects:EditProjectCom.onlyAnAdminOrProject')} />}
            {state.project && state.can_manage && <ProjectForm initial={state.project} options={state.options} submitText={tr('common:more.tfa2984b3')} busy={busy} error={error} onSubmit={submit} onCancel={back} />}
        </div>
    );
};

export default EditProjectCom;
