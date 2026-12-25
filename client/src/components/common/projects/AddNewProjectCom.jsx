import { useEffect, useRef, useState } from 'react';
import { FiArrowLeft } from 'react-icons/fi';
import { useNavigate } from 'react-router-dom';
import { newRequestKey } from '../leads/leadHooks';
import { useExit, useRolePath } from '../roleContext';
import ProjectForm from './ProjectForm';
import { projectApi } from './projectApi';
import { messageOf } from './projectHooks';
import { ErrorNotice } from './projectUi';
import { tr, useLanguage } from '../../../i18n';

const AddNewProjectCom = () => {
    useLanguage();
    const navigate = useNavigate();
    const rolePath = useRolePath();
    const exit = useExit();
    const [options, setOptions] = useState(null);
    const [loadError, setLoadError] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const requestKey = useRef(newRequestKey()); // a retry of the same submit reuses the key, so it can never create two projects

    useEffect(() => {
        const controller = new AbortController();
        projectApi.options(controller.signal).then(setOptions, (err) => err.name !== 'AbortError' && setLoadError(messageOf(err)));
        return () => controller.abort();
    }, []);

    const submit = async (body) => {
        setBusy(true);
        setError('');
        try {
            const { project } = await projectApi.create(body, requestKey.current);
            navigate(rolePath(`/projects/${project.id}`));
        } catch (err) {
            setError(messageOf(err));
            setBusy(false);
        }
    };

    return (
        <div className="cms-page flex w-full flex-col">
            <div className="cms-feature-header flex flex-col gap-2">
                <button onClick={() => exit('/projects')} className="mb-2 flex w-max items-center gap-2 text-xs font-semibold text-(--cms-muted) hover:text-(--cms-accent-text) transition-colors">
                    <FiArrowLeft size={12} className="rtl:-scale-x-100" /> {tr('projects:AddNewProjectCom.backToProjects')}
                </button>
                <h1 className="text-(--cms-ink)">{tr('projects:AddNewProjectCom.newProject')}</h1>
                <p className="mt-1 text-[12px] font-medium text-(--cms-muted)">{tr('projects:AddNewProjectCom.createAConstructionProjectFor')}</p>
            </div>
            {loadError && <ErrorNotice message={loadError} />}
            {!options && !loadError && <p className="text-[13px] font-medium text-(--cms-muted)" role="status">{tr('common:shared.loading')}</p>}
            {options && <ProjectForm options={options} submitText={tr('common:more.t1cab4431')} busy={busy} error={error} onSubmit={submit} onCancel={() => exit('/projects')} />}
        </div>
    );
};

export default AddNewProjectCom;
