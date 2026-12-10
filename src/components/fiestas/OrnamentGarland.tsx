interface OrnamentGarlandProps {
  christmas: boolean;
}

export const OrnamentGarland = ({ christmas }: OrnamentGarlandProps) => (
  <svg
    aria-hidden="true"
    focusable="false"
    viewBox="0 0 68 60"
    className="h-auto w-11 shrink-0 max-[359px]:w-8 md:w-[68px]"
    fill="none"
  >
    {christmas ? (
      <g strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 25C19 14 35 9 62 9M19 18C30 20 45 17 56 13" stroke="#729483" strokeWidth="1.4" />
        <path
          d="m9 22 3-11m2 8 5-13m1 10 7-13m0 11 10-11m-2 9 12-9m-3 8 13-7m-4 6 11-4M10 22l14 1m-9-4 14 1m-8-4 16 1m-8-4 14 1m-5-3 13 1"
          stroke="#8EAD92"
          strokeWidth="1.1"
        />
      </g>
    ) : (
      <g stroke="#C59E49" strokeLinecap="round" strokeLinejoin="round">
        <path d="M33 11C24 0 15 2 17 8c1 5 9 5 16 3Zm0 0C42 0 51 2 49 8c-1 5-9 5-16 3Z" fill="#815E35" />
        <path d="M33 11c-8 4-18 7-28 4m28-4c8 4 18 7 28 4" />
      </g>
    )}

    <g stroke="#E7CD9D" strokeLinecap="round" strokeLinejoin="round">
      <path d={christmas ? 'M29 18v11m20-15v7' : 'M29 13v16m20-13v5'} />
      <path d="M26 32v-3h6v3m14-8v-3h6v3" fill="#C59E49" />
      <circle cx="49" cy="32" r="8" fill="#BF9857" />
      <path d="M44 26c-4 4-3 8 0 11m10-11c4 4 3 8 0 11M49 25v14" stroke="#FBDFAC" strokeWidth=".8" />
      <circle cx="29" cy="44" r="12" fill="#972B32" />
      <path d="M18 40c5 2 17 2 22 0m-22 8c5-2 17-2 22 0" strokeWidth=".8" />
      <path d="M29 39c0 3-2 5-5 5 3 0 5 2 5 5 0-3 2-5 5-5-3 0-5-2-5-5Z" fill="#E7CD9D" stroke="none" />
    </g>
  </svg>
);
