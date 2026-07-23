type Props = { className?: string };

export function HeroIllustration({ className }: Props) {
  return (
    <svg
      className={className}
      viewBox="0 0 800 560"
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label="A doctor in a white coat seated across a desk from a patient, with a smartphone standing on the desk recording their conversation in a clinic"
    >
      <defs>
        <linearGradient id="eh_leaf" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#15C293" />
          <stop offset="1" stopColor="#0E9E70" />
        </linearGradient>
      </defs>
      <circle cx="140" cy="118" r="96" fill="#1094d1" opacity="0.07" />
      <circle cx="690" cy="135" r="118" fill="#10B981" opacity="0.07" />
      <g transform="translate(98,64)">
        <rect width="76" height="76" rx="18" fill="#EAF6FB" />
        <rect x="30" y="14" width="16" height="48" rx="5" fill="#10B981" />
        <rect x="14" y="30" width="48" height="16" rx="5" fill="#10B981" />
      </g>
      <ellipse cx="400" cy="502" rx="332" ry="22" fill="#1094d1" opacity="0.08" />
      <g>
        <path d="M634 450 h116 l-10 74 a14 14 0 0 1 -14 12 h-64 a14 14 0 0 1 -14 -12 z" fill="#F2867E" />
        <rect x="628" y="434" width="128" height="22" rx="9" fill="#F7A39C" />
        <path d="M694 434 C 666 360 654 322 606 304 C 668 304 698 352 700 434 Z" fill="url(#eh_leaf)" />
        <path d="M698 434 C 706 352 746 320 786 320 C 766 360 736 384 706 434 Z" fill="#15C293" />
        <path d="M696 434 C 692 380 698 332 708 304 C 724 344 720 392 706 434 Z" fill="#0E9E70" />
      </g>
      <g>
        <rect x="552" y="196" width="78" height="150" rx="26" fill="#C9D6DF" />
        <rect x="564" y="210" width="54" height="124" rx="18" fill="#D8E1E8" />
      </g>
      <g>
        <rect x="556" y="186" width="20" height="22" fill="#E7B485" />
        <ellipse cx="566" cy="162" rx="31" ry="35" fill="#E7B485" />
        <path d="M536 164 C 534 122 552 114 568 114 C 592 114 601 134 601 160 C 601 181 595 194 587 198 C 591 178 591 148 584 138 C 577 129 560 127 550 137 C 542 145 539 153 539 168 Z" fill="#20243A" />
        <circle cx="543" cy="166" r="7" fill="#E7B485" />
        <path d="M566 206 C 600 206 627 226 635 268 L 641 350 L 492 350 L 500 262 C 508 224 534 206 566 206 Z" fill="#FFC23C" />
        <path d="M566 206 C 548 206 528 216 516 240 L 506 320 L 494 350 L 540 350 Z" fill="#F2A93B" opacity="0.55" />
        <path d="M522 252 C 498 270 472 312 454 344 C 472 352 494 350 502 338 C 516 318 540 288 548 270 Z" fill="#FFC23C" />
        <ellipse cx="457" cy="344" rx="15" ry="12" fill="#E7B485" />
      </g>
      <g>
        <rect x="222" y="178" width="26" height="26" fill="#F4CBA3" />
        <path d="M222 188 h26 v16 h-26 z" fill="#E7B68C" opacity="0.5" />
        <ellipse cx="236" cy="150" rx="33" ry="37" fill="#F4CBA3" />
        <circle cx="206" cy="154" r="7" fill="#F4CBA3" />
        <path d="M203 150 C 200 108 220 104 240 104 C 266 104 272 124 270 150 C 268 138 262 126 240 126 C 224 126 212 132 209 150 Z" fill="#5A3B2E" />
        <path d="M210 158 C 212 184 226 196 240 196 C 256 196 268 182 266 158 C 262 176 250 184 238 184 C 226 184 214 176 210 158 Z" fill="#E7B68C" />
        <circle cx="232" cy="150" r="2.6" fill="#33363F" />
        <circle cx="250" cy="150" r="2.6" fill="#33363F" />
        <path d="M243 163 q5 5 10 0" stroke="#C98F66" strokeWidth="2.4" fill="none" strokeLinecap="round" />
        <g stroke="#2A3340" strokeWidth="2.4" fill="none">
          <circle cx="232" cy="150" r="10" />
          <circle cx="254" cy="150" r="10" />
          <path d="M242 150 h2" />
          <path d="M222 149 l-12 -2" />
        </g>
        <path d="M236 200 C 268 200 296 220 304 262 L 312 360 L 160 360 L 168 262 C 176 220 204 200 236 200 Z" fill="#FFFFFF" />
        <path d="M236 200 C 218 200 198 212 188 236 L 178 330 L 168 360 L 214 360 Z" fill="#E6EEF2" />
        <path d="M236 200 L 252 200 L 240 240 L 232 240 L 220 200 Z" fill="#1094d1" />
        <path d="M222 202 L 240 236 L 250 202 L 245 200 L 240 226 L 227 200 Z" fill="#0E7FB8" />
        <path d="M236 202 L 214 300 M236 202 L 258 300" stroke="#D6E1E8" strokeWidth="3" fill="none" strokeLinecap="round" />
        <rect x="262" y="276" width="16" height="22" rx="3" fill="#10B981" />
        <rect x="266" y="281" width="8" height="3" rx="1.5" fill="#FFFFFF" />
        <path d="M224 206 C 214 244 224 274 244 280 M254 206 C 264 240 256 272 244 280" stroke="#16314F" strokeWidth="5" fill="none" strokeLinecap="round" />
        <circle cx="244" cy="286" r="9" fill="#C9D6DF" stroke="#16314F" strokeWidth="3" />
        <circle cx="244" cy="286" r="3.4" fill="#16314F" />
        <path d="M294 248 C 318 266 332 306 336 340 C 336 352 318 352 308 344 C 298 320 282 288 270 270 Z" fill="#FFFFFF" />
        <path d="M302 298 C 314 314 326 330 332 340 L 312 348 C 300 332 292 320 288 308 Z" fill="#E6EEF2" />
        <ellipse cx="330" cy="342" rx="15" ry="12" fill="#F4CBA3" />
      </g>
      <g>
        <path d="M200 358 L176 466 M236 358 L260 466" stroke="#AEBCC6" strokeWidth="7" strokeLinecap="round" />
        <path d="M576 358 L552 466 M612 358 L636 466" stroke="#AEBCC6" strokeWidth="7" strokeLinecap="round" />
        <path d="M196 414 h44 M572 414 h44" stroke="#C2CFD8" strokeWidth="5" strokeLinecap="round" />
        <rect x="158" y="356" width="486" height="12" rx="4" fill="#D7E0E6" />
        <rect x="150" y="342" width="500" height="16" rx="7" fill="#EFF4F7" />
        <rect x="150" y="342" width="500" height="6" rx="3" fill="#F8FBFD" />
      </g>
      <g>
        <g transform="rotate(-6 219 338)">
          <rect x="196" y="330" width="46" height="16" rx="3" fill="#FFFFFF" stroke="#DCE4EA" strokeWidth="1.5" />
          <rect x="204" y="334" width="30" height="2.5" rx="1" fill="#BCD9EC" />
          <rect x="204" y="339" width="22" height="2.5" rx="1" fill="#D7E6F0" />
        </g>
        <path d="M556 322 h28 l-3 20 a6 6 0 0 1 -6 5 h-10 a6 6 0 0 1 -6 -5 z" fill="#FFFFFF" />
        <path d="M584 326 q11 1 10 9 q-1 8 -10 8 l0 -4 q5 0 5 -4 q0 -4 -5 -4 z" fill="#FFFFFF" />
        <rect x="556" y="320" width="28" height="5" rx="2" fill="#1094d1" />
      </g>
      <g transform="rotate(-5 404 322)">
        <path d="M384 372 l40 0 l-6 -16 l-28 0 z" fill="#9FB0BC" />
        <rect x="376" y="268" width="56" height="106" rx="11" fill="#16263F" />
        <rect x="382" y="276" width="44" height="90" rx="6" fill="#0B3A57" />
        <circle cx="395" cy="290" r="4.5" fill="#FF4D4D" />
        <text x="403" y="293.5" fontFamily="Arial, Helvetica, sans-serif" fontSize="9" fontWeight="700" fill="#FF7A7A">REC</text>
        <g fill="#39C0EC">
          <rect x="389" y="318" width="3.4" height="12" rx="1.7" />
          <rect x="396" y="312" width="3.4" height="24" rx="1.7" />
          <rect x="403" y="306" width="3.4" height="36" rx="1.7" />
          <rect x="410" y="314" width="3.4" height="20" rx="1.7" />
          <rect x="417" y="320" width="3.4" height="8" rx="1.7" />
        </g>
        <rect x="399" y="346" width="8" height="13" rx="4" fill="#5BC6EA" />
        <path d="M395 354 a8 8 0 0 0 16 0" stroke="#5BC6EA" strokeWidth="1.8" fill="none" />
        <path d="M403 362 v4 M398 366 h10" stroke="#5BC6EA" strokeWidth="1.8" strokeLinecap="round" />
      </g>
      <g fill="none" strokeLinecap="round">
        <path d="M362 300 C 350 308 350 332 362 340" stroke="#1094d1" strokeWidth="3.4" opacity="0.85" />
        <path d="M350 292 C 332 304 332 336 350 348" stroke="#1094d1" strokeWidth="3.4" opacity="0.45" />
        <path d="M446 300 C 458 308 458 332 446 340" stroke="#10B981" strokeWidth="3.4" opacity="0.85" />
        <path d="M458 292 C 476 304 476 336 458 348" stroke="#10B981" strokeWidth="3.4" opacity="0.45" />
        <path d="M386 260 C 396 254 412 254 422 260" stroke="#5BC6EA" strokeWidth="3" opacity="0.7" />
        <path d="M378 250 C 394 240 414 240 430 250" stroke="#5BC6EA" strokeWidth="3" opacity="0.4" />
      </g>
    </svg>
  );
}
