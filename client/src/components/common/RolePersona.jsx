import { useAuth } from './auth/useAuth';
import { useRole } from './roleContext';

// Persona details some roles show in screen headers, e.g. "Leads · Site Engineer" and "Site Engineer: <signed-in user's name>".
// Nothing renders for roles without a persona. scope="project" reads projectPersona instead of persona.
const usePersona = (scope) => {
    const role = useRole();
    const { user } = useAuth();
    const persona = scope === 'project' ? role.projectPersona : role.persona;
    return persona && user ? { ...persona, name: user.name } : null;
};

// " · Site Engineer", appended to an eyebrow label.
export const PersonaSuffix = ({ scope }) => {
    const persona = usePersona(scope);
    return persona ? ` · ${persona.title}` : null;
};

// " · Site Engineer: <name>", appended to a sentence.
export const PersonaInline = ({ scope }) => {
    const persona = usePersona(scope);
    if (!persona) return null;
    return (
        <>
            {' '}· {persona.title}:{' '}
            <span className="font-semibold text-(--cms-ink-2)">{persona.name}</span>
        </>
    );
};

// "Site Engineer: <signed-in user's name>" as its own line.
export const PersonaLine = ({ scope, className }) => {
    const persona = usePersona(scope);
    if (!persona) return null;
    return (
        <p className={className}>
            {persona.title}: <span className="font-semibold text-(--cms-ink-2)">{persona.name}</span>
        </p>
    );
};
