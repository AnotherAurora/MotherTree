"use client";

import { useEffect, useRef } from "react";

/**
 * Commits the input's value on the browser's native `change` event.
 *
 * React's `onChange` mirrors the `input` event, which fires while typing but
 * does not imply a committed value. Number-input steppers (spinner clicks,
 * arrow keys, wheel) do fire `input` and `change` immediately without blur, so
 * listening to `change` lets stepped values commit without waiting for blur.
 */
export function useNativeChangeCommit(onCommit: (value: string) => void) {
  const ref = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const handleChange = () => onCommit(element.value);
    element.addEventListener("change", handleChange);
    return () => element.removeEventListener("change", handleChange);
  }, [onCommit]);

  return ref;
}
