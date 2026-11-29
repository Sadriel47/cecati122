import { useState, useEffect } from 'react';
import { isValidImageSrc, resolveSmartImageState } from '../../utils/imageUtils';
import {
  DEFAULT_IMAGE_QUALITY,
  DEFAULT_IMAGE_WIDTH,
  resolveSmartImageRenderProps,
} from '../../utils/imageUrl';

export { isValidImageSrc, resolveSmartImageState, resolveSmartImageRenderProps };

/**
 * Renderiza una imagen dinámica con manejo consistente de URLs vacías, inválidas o rotas,
 * optimización al renderizar para Unsplash y carga diferida por defecto.
 */
export function SmartImage({
  src,
  alt = '',
  className = '',
  fallbackClassName = '',
  fallbackIcon = 'ri-image-line',
  fallbackLabel = '',
  priority = false,
  width,
  height,
  imageWidth = DEFAULT_IMAGE_WIDTH,
  imageQuality = DEFAULT_IMAGE_QUALITY,
  sizes,
  srcSet,
  loading,
  decoding,
  fetchPriority,
  ...imgProps
}) {
  const [hasError, setHasError] = useState(false);
  const [retryOriginal, setRetryOriginal] = useState(false);

  useEffect(() => {
    setHasError(false);
    setRetryOriginal(false);
  }, [src]);

  const { effectiveSrc, canRetryOriginal, imgAttributes } = resolveSmartImageRenderProps({
    src,
    priority,
    retryOriginal,
    imageWidth,
    imageQuality,
    width,
    height,
    sizes,
    srcSet,
    loading,
    decoding,
    fetchPriority,
  });

  const state = resolveSmartImageState({
    src: effectiveSrc,
    alt,
    hasError,
    className,
    fallbackClassName,
    fallbackIcon,
    fallbackLabel,
  });

  if (state.mode === 'fallback') {
    return (
      <div
        role={state.role}
        aria-label={state.ariaLabel}
        className={state.containerClassName}
      >
        <i className={`${state.fallbackIcon} text-2xl opacity-75`} aria-hidden="true"></i>
      </div>
    );
  }

  return (
    <img
      src={state.src}
      alt={state.alt}
      className={state.className}
      onError={() => {
        if (canRetryOriginal) {
          setRetryOriginal(true);
        } else {
          setHasError(true);
        }
      }}
      {...imgAttributes}
      {...imgProps}
    />
  );
}
