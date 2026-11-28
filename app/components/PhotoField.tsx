'use client';

import Image from 'next/image';
import { useRef, useState, useEffect, useImperativeHandle, forwardRef } from 'react';
import { compressImage, uploadPhoto } from '../lib/photos';

const MAX_PHOTO_BYTES = 8 * 1024 * 1024;

export interface PhotoFieldRef {
  /** true si el usuario eligió o quitó una foto desde el último set(). */
  readonly dirty: boolean;
  /** Fija el valor inicial (URL existente) y marca el campo como limpio. */
  set(value: string | null): void;
  reset(): void;
  /** Sube la foto nueva (si la hay) y devuelve la URL final a guardar. Lanza PhotoUploadError si falla. */
  resolve(): Promise<string | null>;
}

interface Props {
  inputId: string;
}

const PhotoField = forwardRef<PhotoFieldRef, Props>(function PhotoField({ inputId }, ref) {
  const [value, setValue] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const blobRef = useRef<Blob | null>(null);
  const dirtyRef = useRef(false);
  const objectUrlRef = useRef<string | null>(null);

  function revokeObjectUrl() {
    if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
    objectUrlRef.current = null;
  }

  useEffect(() => revokeObjectUrl, []);

  function applyValue(v: string | null, dirty: boolean) {
    revokeObjectUrl();
    blobRef.current = null;
    dirtyRef.current = dirty;
    setValue(v);
    setError(null);
    if (fileRef.current) fileRef.current.value = '';
  }

  useImperativeHandle(ref, () => ({
    get dirty() { return dirtyRef.current; },
    set(v: string | null) { applyValue(v, false); },
    reset() { applyValue(null, false); },
    async resolve() {
      if (blobRef.current) return uploadPhoto(blobRef.current);
      return value;
    },
  }));

  async function handleFile(file: File | undefined) {
    if (!file) return;
    setError(null);
    if (!file.type.startsWith('image/')) {
      setError('Ese archivo no es una imagen. Elige un JPG, PNG o similar.');
      return;
    }
    if (file.size > MAX_PHOTO_BYTES) {
      setError('La foto pesa más de 8 MB. Elige una más liviana.');
      return;
    }
    try {
      const blob = await compressImage(file);
      revokeObjectUrl();
      objectUrlRef.current = URL.createObjectURL(blob);
      blobRef.current = blob;
      dirtyRef.current = true;
      setValue(objectUrlRef.current);
    } catch {
      setError('No se pudo leer la foto. Intenta con otra.');
    }
    if (fileRef.current) fileRef.current.value = '';
  }

  return (
    <div className="photo-field">
      {!value ? (
        <div className="photo-drop">
          <label className="photo-drop-btn" htmlFor={inputId}>
            <svg className="icon" aria-hidden="true"><use href="#i-image"/></svg>
            <span>Galería</span>
            <input
              ref={fileRef}
              className="photo-input"
              id={inputId}
              type="file"
              accept="image/*"
              onChange={(e) => handleFile(e.target.files?.[0])}
            />
          </label>
          <label className="photo-drop-btn" htmlFor={`${inputId}-cam`}>
            <svg className="icon" aria-hidden="true"><use href="#i-camera"/></svg>
            <span>Cámara</span>
            <input
              className="photo-input"
              id={`${inputId}-cam`}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={(e) => handleFile(e.target.files?.[0])}
            />
          </label>
        </div>
      ) : (
        <div className="photo-preview">
          {/* unoptimized: preview local (data/blob URL) del archivo recién elegido; no pasa por el optimizador */}
          <Image src={value} alt="Vista previa de la foto" width={0} height={0} unoptimized style={{ width: '100%', height: 'auto' }} decoding="async" />
          <button className="photo-remove" type="button" onClick={() => applyValue(null, true)}>
            Quitar
          </button>
        </div>
      )}
      {error && <p className="photo-error" role="alert">{error}</p>}
    </div>
  );
});

export default PhotoField;
