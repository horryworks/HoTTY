import { useEffect, useState } from 'react';

/**
 * How long the consenting button stays disabled after a question appears.
 * Several questions can be queued at once; without this, the second click of a
 * double-click on the first one's button would land on the next question's
 * button, unread.
 */
export const ARM_DELAY_MS = 600;

/**
 * True once `item` has been on screen for `ARM_DELAY_MS`. Every new item starts
 * disarmed, including one that replaces another in place: the state remembers
 * which item it armed, so there is no render in which the old answer still
 * counts for the new question.
 */
export function useArmDelay(item: object | null): boolean {
    const [armedFor, setArmedFor] = useState<object | null>(null);

    useEffect(() => {
        if (!item) return;
        const timer = setTimeout(() => setArmedFor(item), ARM_DELAY_MS);
        return () => clearTimeout(timer);
    }, [item]);

    return item !== null && armedFor === item;
}
