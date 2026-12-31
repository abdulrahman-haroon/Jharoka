export const blobUrl = (data: ArrayBuffer, type: string) => URL.createObjectURL(new Blob([data], { type }));

export function Media({ src, type, name }: { src: string; type: string; name: string }) {
  if (type.startsWith("video/")) return <video src={src} controls autoPlay aria-label={name} />;
  if (type.startsWith("audio/")) return <audio src={src} controls autoPlay aria-label={name} />;
  if (type === "application/pdf" || type.startsWith("text/")) return <iframe src={src} title={name} />;
  return <img src={src} alt={name} />;
}
