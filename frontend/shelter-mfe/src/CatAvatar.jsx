// Illustrated placeholder for cats without a photo, tinted by fur colour.
const FUR = {
  brown: ['#9c6b4e', '#f3e3d6'],
  cream: ['#e9d3a6', '#fbf2df'],
  ginger: ['#e8893a', '#fde6cf'],
  black: ['#2b2b33', '#e3e0ea'],
  white: ['#f7f4ef', '#dfe9f0'],
  grey: ['#9aa0a8', '#e7ebef'],
};

export default function CatAvatar({ color }) {
  const [fur, bg] = FUR[color] ?? ['#c8a27a', '#f5ede2'];
  const eye = color === 'black' ? '#f2cc8f' : '#3d405b';
  const line = color === 'black' ? '#8c8798' : '#3d405b';
  return (
    <svg viewBox="0 0 200 200" width="100%" height="100%" preserveAspectRatio="xMidYMid slice" role="img" aria-label="Cat illustration">
      <rect width="200" height="200" fill={bg} />
      <polygon points="42,100 56,28 102,72" fill={fur} />
      <polygon points="158,100 144,28 98,72" fill={fur} />
      <polygon points="56,84 61,46 86,70" fill="#f4b6b6" />
      <polygon points="144,84 139,46 114,70" fill="#f4b6b6" />
      <ellipse cx="100" cy="118" rx="66" ry="58" fill={fur} />
      <ellipse cx="75" cy="112" rx="9" ry="12" fill={eye} />
      <ellipse cx="125" cy="112" rx="9" ry="12" fill={eye} />
      <circle cx="78" cy="108" r="3" fill="#fff" />
      <circle cx="128" cy="108" r="3" fill="#fff" />
      <polygon points="93,130 107,130 100,138" fill="#e58b8b" />
      <path d="M100 138 q-7 9 -15 4 M100 138 q7 9 15 4" stroke={line} strokeWidth="2.5" fill="none" strokeLinecap="round" />
      <path d="M60 132 l-30 -6 M60 140 l-30 4 M140 132 l30 -6 M140 140 l30 4" stroke={line} strokeWidth="2" strokeLinecap="round" opacity="0.6" />
    </svg>
  );
}
