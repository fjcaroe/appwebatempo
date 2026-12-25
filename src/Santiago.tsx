// Panorámica de la reserva. La luz cambia con el horario y el marcador con la comuna.
const buildings = [
  [0, 104, 25],
  [21, 118, 17],
  [33, 88, 18],
  [48, 111, 14],
  [62, 97, 19],
  [85, 119, 16],
  [98, 99, 20],
  [115, 104, 12],
  [131, 123, 25],
  [159, 105, 14],
  [172, 113, 16],
  [188, 95, 14],
  [203, 121, 18],
  [226, 109, 21],
  [250, 129, 14],
  [275, 115, 18],
  [303, 125, 18],
  [321, 121, 23],
  [407, 117, 20],
  [426, 120, 17],
  [452, 84, 18],
  [470, 102, 17],
]

export default function Santiago({ time, area }: { time: string; area: string }) {
  const evening = time >= '17:00'
  const pin = area === 'area4' ? 403 : area === 'area2' ? 298 : area === 'area3' ? 184 : 346
  return (
    <svg
      className="panorama"
      viewBox="0 0 480 186"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="sky" x2="0" y2="1">
          <stop stopColor={evening ? '#91c5ad' : '#9ed3be'} />
          <stop offset=".7" stopColor={evening ? '#ffca97' : '#f2fbf4'} />
        </linearGradient>
        <linearGradient id="high" x2=".1" y2="1">
          <stop stopColor="#83beaa" />
          <stop offset="1" stopColor="#dae3dc" />
        </linearGradient>
        <linearGradient id="glass" x2=".65" y2=".35">
          <stop stopColor="#2e715f" />
          <stop offset=".6" stopColor="#72ad99" />
          <stop offset="1" stopColor="#438674" />
        </linearGradient>
        <linearGradient id="marker" x1=".2" x2=".8" y2="1">
          <stop stopColor="#ff9948" />
          <stop offset="1" stopColor="#e5570f" />
        </linearGradient>
        <pattern id="windows" width="5" height="5" patternUnits="userSpaceOnUse">
          <path d="M1 1h2v2H1z" fill="#e6efe8" opacity=".75" />
        </pattern>
        <pattern id="floors" width="18" height="3.5" patternUnits="userSpaceOnUse">
          <path d="M0 1h18" stroke="#e9f2eb" strokeWidth=".7" />
        </pattern>
        <g id="poplar">
          <path d="M0 1V-20" stroke="#1b4937" strokeWidth="1.5" />
          <path d="M0-6C-9-6-3-38 0-40C3-38 9-6 0-6Z" fill="currentColor" />
        </g>
        <path
          id="bird"
          d="M-7-3Q-2-3 0 1Q3-3 7-2"
          fill="none"
          stroke="#3c7f6d"
          strokeWidth="1.65"
          strokeLinecap="round"
        />
      </defs>
      <rect width="480" height="186" fill="url(#sky)" />
      <circle
        cx={evening ? 238 : 216}
        cy={evening ? 79 : 57}
        r="29"
        fill={evening ? '#fc812b' : '#ffad58'}
      />
      <g fill="white" opacity=".82">
        <path d="M-5 48Q8 40 18 42Q34 26 54 42Q70 41 76 48ZM125 66Q130 59 145 60Q161 44 177 57Q199 54 210 66ZM378 49Q387 41 399 43Q421 22 439 43Q451 41 474 49Z" />
        <path d="M21 56h71l-35 2ZM270 35h51l-31 2ZM393 56h45l-14 1.6Z" />
      </g>
      <use href="#bird" transform="translate(165 31) scale(.88)" />
      <use href="#bird" transform="translate(186 23) scale(.63)" />
      <use href="#bird" transform="translate(149 42) scale(.6)" />
      <path
        fill="url(#high)"
        d="M0 89 42 68 48 71 74 50 108 82 132 69 154 82 170 74 181 84 196 77 207 80 243 56 250 58 269 40 292 61 304 66 318 78 330 70 355 92 400 60 422 73 451 51 480 68V162H0Z"
      />
      <path
        fill="#f0f9f2"
        d="M0 89 42 68 48 71 74 50 108 82 78 64 85 74 71 65 50 84 53 77 44 79 41 73ZM108 82 132 69 154 82 131 74 134 81 126 77ZM200 85 243 56 250 58 269 40 292 61 304 66 322 81 295 69 285 61 290 71 271 53 267 62 265 55 245 77 250 65 239 64 222 83 227 74ZM365 85 400 60 422 73 401 66 395 76 395 69ZM422 73 451 51 480 68 452 58 458 68 446 61 433 73 437 66Z"
      />
      <path
        fill="#7cb7a3"
        d="M0 100 37 83 65 90 98 78 126 95 148 90 190 109 234 84 245 87 274 65 297 86 311 83 343 99 382 81 398 85 414 79 439 89 480 68V150H0Z"
      />
      <path
        fill="#b1d0c1"
        d="M147 116 234 84 245 87 274 65 258 85 264 83 245 103 238 97 193 118ZM338 105 382 81 398 85 414 79 392 96 380 91Z"
      />
      <path d="M0 96Q42 82 112 109T238 114Q267 91 311 103T401 94Q451 76 480 91V154H0Z" fill="#72ad99" />
      <path d="M0 137 50 116 105 130Q200 95 292 123T480 90V186H0Z" fill="#c4e3d4" />
      <g>
        {buildings.map(([x, y, w], i) => (
          <g key={x}>
            <rect
              x={x}
              y={y}
              width={w}
              height={157 - y}
              fill={['#468977', '#82bda9', '#b2d1c2', '#67a28e'][i % 4]}
            />
            <rect
              x={x + 1}
              y={y + 3}
              width={w - 2}
              height={154 - y}
              fill={i % 2 ? 'url(#windows)' : 'url(#floors)'}
            />
            <rect x={x} y={y} width={w * 0.32} height={157 - y} fill="#276a58" opacity=".48" />
          </g>
        ))}
      </g>
      <g>
        <path d="M66 154 71 110 80 104 89 113 93 154Z" fill="#307361" />
        <path d="M83 112Q86 54 97 21L108 18Q121 66 121 141L76 150Z" fill="url(#glass)" />
        <path d="M98 23Q107 87 103 146H86L90 64Z" fill="#387b69" />
        <path d="M108 18Q116 64 114 141L120 140Q120 64 108 18Z" fill="#dde6df" />
        <path d="M83 112Q86 54 97 21L108 18Q121 66 121 141L76 150Z" fill="url(#floors)" opacity=".65" />
        <path
          d="M97 21Q94 94 94 143M104 20Q113 83 108 139"
          stroke="#ecf5ee"
          strokeWidth="1"
          opacity=".85"
          fill="none"
        />
        <path d="M123 146V86L137 78 149 85V146Z" fill="#317462" />
        <path d="M137 78 149 85V146H137Z" fill="#81bca8" />
        <path d="M123 146V86L137 78 149 85V146Z" fill="url(#floors)" />
        <path
          d="M154 151V123H169V117H179V151ZM42 150V106L61 99V150ZM206 145V113L220 106V145Z"
          fill="#337664"
        />
      </g>
      <path
        d="M0 125Q32 122 39 137Q54 126 71 133Q106 125 131 143Q148 135 155 143Q183 131 213 142L240 150H0Z"
        fill="#246755"
      />
      <path d="M0 151Q120 140 220 145T480 138V186H0Z" fill="#b6d5c6" />
      <path d="M0 148Q45 133 127 146T324 142L274 152 198 154 145 159H0Z" fill="#4a8d7b" />
      <path d="M0 145Q30 132 80 146L98 147Q150 147 211 163L160 172 87 186H0Z" fill="#245240" />
      <path
        d="M480 103Q454 96 441 110Q421 103 411 126Q403 117 388 124Q375 130 356 129T301 144Q341 147 390 146T480 141Z"
        fill="#296c5a"
      />
      <path d="M279 143Q426 144 363 156T219 186H480V137Z" fill="#5d9884" />
      <path
        d="M61 186Q84 174 176 166T297 147Q276 159 216 167T127 186ZM268 166 351 156 295 167 233 172Z"
        fill="#eff8f1"
      />
      <path d="M335 186Q397 170 420 154T480 132V186Z" fill="#1b4937" />
      <g>
        {[
          [4, 172, 2],
          [26, 166, 1.4],
          [53, 169, 1.8],
          [73, 166, 1.1],
          [96, 168, 0.75],
          [156, 163, 0.6],
          [372, 150, 0.65],
          [387, 149, 0.88],
          [402, 154, 1.2],
          [427, 160, 1.4],
          [438, 159, 0.8],
          [466, 167, 2],
          [481, 164, 2.5],
        ].map(([x, y, k], i) => (
          <use
            href="#poplar"
            key={x}
            transform={'translate(' + x + ' ' + y + ') scale(' + k + ')'}
            color={['#164432', '#216452', '#337664'][i % 3]}
          />
        ))}
      </g>
      <path
        d="M0 167Q26 154 38 165Q70 155 79 176Q130 167 145 186H0ZM344 186Q352 173 379 176Q400 151 421 167Q434 127 461 149L480 143V186Z"
        fill="#12402e"
      />
      <g transform={'translate(' + pin + ' 0)'}>
        <ellipse cx="0" cy="135" rx="26" ry="5.2" fill="#266957" opacity=".36" />
        <ellipse cx="0" cy="134" rx="13" ry="2.5" fill="#fff" />
        <path d="M0 131C-5 125-37 91-37 69A37 37 0 0 1 37 69C37 91 5 125 0 131Z" fill="url(#marker)" />
        <circle cx="0" cy="68" r="16" fill="white" />
      </g>
    </svg>
  )
}
