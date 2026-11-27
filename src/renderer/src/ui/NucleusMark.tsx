interface NucleusMarkProps {
  size?: number;
  className?: string;
}

/** Emblème Nucléus : un noyau de particules colorées. */
export function NucleusMark({ size = 26, className }: NucleusMarkProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <circle cx="25" cy="25" r="13" fill="#7B61FF" />
      <circle cx="40" cy="23" r="11" fill="#F2479B" />
      <circle cx="38" cy="39.5" r="12" fill="#FF8B3D" />
      <circle cx="23" cy="40.5" r="10" fill="#22C3EE" />
      <circle cx="31.5" cy="31.5" r="7" fill="#FFC53D" />
      <circle cx="44.5" cy="31" r="4.2" fill="#16C79A" />
    </svg>
  );
}
