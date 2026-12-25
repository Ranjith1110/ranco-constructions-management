import { useParams } from 'react-router-dom';
import { FiArrowLeft, FiBox } from 'react-icons/fi';
import { useExit, useRole } from '../roleContext';
import { tr, useLanguage } from '../../../i18n';

const ProjectDrawingViewerCom = () => {
    useLanguage();
    const exit = useExit();
    const { id } = useParams();
    const { persona } = useRole();

    return (
        <div className="cms-drawing-area cms-surface flex w-full flex-col">

            {/* Header Area */}
            <div className="flex items-center justify-between px-4 py-4">
                <button
                    onClick={() => exit(`/projects/${id}`)}
                    className="flex items-center gap-2 text-xs font-semibold text-(--cms-muted) hover:text-(--cms-ink) transition-colors"
                >
                    <FiArrowLeft size={14} className="rtl:-scale-x-100" /> {tr('projects:ProjectDrawingViewerCom.back')}
                </button>

                <div className="text-end">
                    <p className="text-xs font-semibold text-(--cms-muted)">
                        {tr('projects:ProjectDrawingViewerCom.project')}{id || '34'}
                        {persona && (
                            <> · {persona.title.toUpperCase()}: <span className="text-(--cms-ink-2)">{persona.name.toUpperCase()}</span></>
                        )}
                    </p>
                    <h1 className="text-(--cms-ink)">
                        {tr('projects:ProjectDrawingViewerCom.3dDrawingViewer')}
                    </h1>
                </div>
            </div>

            {/* Empty Upload State */}
            <div className="flex flex-1 items-center justify-center px-4 pb-8">
                <div className="flex h-full w-full max-w-6xl cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed border-(--cms-line) bg-(--cms-subtle) transition-colors hover:border-primary/40 hover:bg-primary/5 dark:hover:border-primary/40 dark:hover:bg-primary/5">

                    <div className="flex h-16 w-16 items-center justify-center rounded-full bg-(--cms-hover) text-(--cms-muted) mb-4">
                        <FiBox size={24} />
                    </div>

                    <h2 className="text-[16px] font-bold text-(--cms-ink) mb-2">
                        {tr('projects:ProjectDrawingViewerCom.uploadA3dModel')}
                    </h2>

                    <p className="text-[12px] font-medium text-(--cms-muted)">
                        {tr('projects:ProjectDrawingViewerCom.glbOrGltfUpTo')}
                    </p>

                </div>
            </div>

        </div>
    );
};

export default ProjectDrawingViewerCom;