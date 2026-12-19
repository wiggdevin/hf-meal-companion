export default function PhotoPrivacyNotice({ className = "" }: { className?: string }) {
  return <p className={`m-0 px-1 text-tiny text-muted ${className}`.trim()}>
    Keep medicines, prescriptions and labels with names out of the photo.
  </p>;
}
