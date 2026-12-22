type Props = { label?: string; tone?: "primary" | "secondary"; onClick?: () => void };

export default function Action({ label = "Continue", tone = "primary", onClick }: Props) {
  return (
    <button type="button" className={tone} onClick={onClick}>
      {label}
    </button>
  );
}
