import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { formatMoney, useMoney } from '../utils/money';

/**
 * AnimatedPrice
 * Renders a stored (US dollar) price in the viewer's own currency, using
 * JetBrains Mono (font-mono token).
 * When the price prop changes, the old value slides/fades out with a
 * strike-through and the new value slides/fades in.
 *
 * @param {{ price: string|number, className?: string }} props
 */
const AnimatedPrice = ({ price, className = '' }) => {
  useMoney(); // re-render when the currency or rates change
  // Track [current, previous] so we can animate the transition. A new price is
  // picked up while rendering (React's pattern for state that follows a prop),
  // not in an effect, so the old value never flashes for an extra render.
  const [displayState, setDisplayState] = useState({ current: price, previous: null });
  if (price !== displayState.current) {
    setDisplayState({ current: price, previous: displayState.current });
  }

  // Clear the "previous" reference after the animation completes.
  useEffect(() => {
    if (displayState.previous === null) return undefined;
    const timer = setTimeout(() => setDisplayState((s) => ({ ...s, previous: null })), 500);
    return () => clearTimeout(timer);
  }, [displayState]);

  const { current, previous } = displayState;

  return (
    <span className={`font-mono relative inline-flex flex-col items-end overflow-hidden ${className}`}>
      {/* Outgoing / old price – strikes through then fades up */}
      <AnimatePresence>
        {previous !== null && (
          <motion.span
            key={`old-${previous}`}
            initial={{ opacity: 1, y: 0, textDecoration: 'line-through' }}
            animate={{ opacity: 0.5, textDecoration: 'line-through' }}
            exit={{ opacity: 0, y: -16 }}
            transition={{ duration: 0.35 }}
            className="absolute inset-0 flex items-center justify-end text-gray-400"
          >
            {formatMoney(previous)}
          </motion.span>
        )}
      </AnimatePresence>

      {/* Incoming / current price – slides up from below */}
      <motion.span
        key={`new-${current}`}
        initial={previous !== null ? { opacity: 0, y: 16 } : { opacity: 1, y: 0 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35 }}
      >
        {formatMoney(current)}
      </motion.span>
    </span>
  );
};

export default AnimatedPrice;
