// Dibujo del icono de Yape en SVG (no necesita internet ni un archivo de imagen)
export const LogoYape = ({ size = 28 }: { size?: number }) => (
    <svg width={size} height={size} viewBox="0 0 48 48" role="img" aria-label="Yape" className="shrink-0">
        <rect width="48" height="48" rx="11" fill="#742284" />
        <rect x="0.75" y="0.75" width="46.5" height="46.5" rx="10.25" fill="none" stroke="#ffffff" strokeOpacity="0.45" strokeWidth="1.5" />
        <path d="M17 7h14a6 6 0 0 1 6 6v5a6 6 0 0 1-6 6h-3l-4 5-4-5h-3a6 6 0 0 1-6-6v-5a6 6 0 0 1 6-6z" fill="#10cbb4" />
        <text x="24" y="20" textAnchor="middle" fontFamily="Arial, sans-serif" fontWeight="700" fontSize="12" fill="#742284">S/</text>
        <text x="24" y="41" textAnchor="middle" fontFamily="'Segoe Script', 'Brush Script MT', cursive" fontWeight="700" fontSize="14" fill="#ffffff">yape</text>
    </svg>
);
