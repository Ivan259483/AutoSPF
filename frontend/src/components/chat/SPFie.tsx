import { memo, useEffect, useRef } from 'react';

export default memo(function SPFie({ typing = false }: { typing?: boolean }) {
    const mascotRef = useRef<HTMLSpanElement>(null);

    useEffect(() => {
        const mascot = mascotRef.current;
        if (!mascot) return;

        const composer = mascot.closest('.concierge-stage')?.querySelector('.composer-input-wrap textarea');
        const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
        let visible = false;
        let listeners: AbortController | undefined;
        let frame: number | undefined;
        let x = 0;
        let y = 0;

        const follow = () => {
            frame = undefined;
            const { left, top, width, height } = mascot.getBoundingClientRect();
            if (!width || !height) return;

            const dx = x - left - width / 2;
            const dy = y - top - height / 2;
            // Follow at 1/16 scale nearby, then cap the gaze on an ellipse at the same angle.
            const divisor = Math.max(16, Math.hypot(dx / (width * 0.115), dy / (height * 0.085)));
            mascot.style.setProperty('--spfie-gaze', `${dx / divisor}px ${dy / divisor}px`);
        };

        const onMove = (event: MouseEvent) => {
            x = event.clientX;
            y = event.clientY;
            frame ??= requestAnimationFrame(follow);
        };

        const resetGaze = (value = '') => {
            if (frame !== undefined) cancelAnimationFrame(frame);
            frame = undefined;
            mascot.style.setProperty('--spfie-gaze', value);
        };

        // Each input restores the CSS typing pose, even when the prop is already true.
        const onInput = () => resetGaze();
        const onLeave = () => resetGaze('none');

        const stop = () => {
            listeners?.abort();
            listeners = undefined;
            resetGaze();
        };

        const syncTracking = () => {
            if (!visible || document.hidden || reducedMotion.matches) {
                stop();
                return;
            }
            if (listeners) return;
            listeners = new AbortController();
            const { signal } = listeners;
            window.addEventListener('mousemove', onMove, { capture: true, passive: true, signal });
            document.documentElement.addEventListener('mouseleave', onLeave, { signal });
            window.addEventListener('blur', onLeave, { signal });
            composer?.addEventListener('input', onInput, { signal });
        };

        const observer = new IntersectionObserver(([entry]) => {
            visible = entry.isIntersecting;
            syncTracking();
        });
        observer.observe(mascot);
        reducedMotion.addEventListener('change', syncTracking);
        document.addEventListener('visibilitychange', syncTracking);
        return () => {
            observer.disconnect();
            reducedMotion.removeEventListener('change', syncTracking);
            document.removeEventListener('visibilitychange', syncTracking);
            stop();
        };
    }, []);

    return (
        <span ref={mascotRef} className={`spfie${typing ? ' is-typing' : ''}`} role="img" aria-label="SPFie">
            <span className="spfie-eye" />
            <span className="spfie-eye" />
            <svg className="spfie-sparkle" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M12 0C14 9 15 10 24 12C15 14 14 15 12 24C10 15 9 14 0 12C9 10 10 9 12 0Z" />
            </svg>
        </span>
    );
});
