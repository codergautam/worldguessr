import type { profileSeries, valueAxis, ProfilePoint } from './series';

export function createProfileZoom(hooks: Pick<typeof import('react'), 'useMemo' | 'useState' | 'useEffect' | 'useRef'>):
    (rows: Parameters<typeof profileSeries>[0], options: Parameters<typeof profileSeries>[1], lang: string) => {
        points: (ProfilePoint & { edge?: boolean })[];
        axis: ReturnType<typeof valueAxis>;
        moving?: boolean;
    };
