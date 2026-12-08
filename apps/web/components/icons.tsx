// 20px outline icons, 1.5px stroke. One family across the product.
import type { SVGProps } from "react";

type P = SVGProps<SVGSVGElement> & { size?: number };
const base = (size = 20) => ({ width: size, height: size, viewBox: "0 0 20 20", fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true });

export const IconCheck = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="M4.5 10.5l3.5 3.5 7.5-8" /></svg>);
export const IconCross = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="M5.5 5.5l9 9M14.5 5.5l-9 9" /></svg>);
export const IconClock = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><circle cx="10" cy="10" r="7" /><path d="M10 6.2V10l2.6 1.6" /></svg>);
export const IconBag = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="M4 7h12l-.8 9.2a1 1 0 0 1-1 .8H5.8a1 1 0 0 1-1-.8L4 7z" /><path d="M7.2 7V5.8a2.8 2.8 0 0 1 5.6 0V7" /></svg>);
export const IconReturn = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="M7.5 5L4 8.5 7.5 12" /><path d="M4 8.5h8a4 4 0 0 1 0 8H9" /></svg>);
export const IconDash = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="M5 10h10" /></svg>);
export const IconArrowRight = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="M4 10h12M11.5 5.5L16 10l-4.5 4.5" /></svg>);
export const IconExternal = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="M8 5H5v10h10v-3" /><path d="M11 4h5v5M16 4l-7 7" /></svg>);
export const IconCopy = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><rect x="7" y="7" width="9" height="9" rx="2" /><path d="M13 7V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v7a1 1 0 0 0 1 1h2" /></svg>);
export const IconWallet = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="M3.5 6.5h12a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1v-9z" /><path d="M3.5 6.5l9-2.5v2.5" /><circle cx="13.2" cy="11.5" r=".8" fill="currentColor" stroke="none" /></svg>);
export const IconRails = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="M3 5.5h11M3 10h11M3 14.5h11" /><rect x="14.5" y="4.5" width="2" height="2" fill="currentColor" stroke="none" /><rect x="14.5" y="9" width="2" height="2" fill="currentColor" stroke="none" /><rect x="14.5" y="13.5" width="2" height="2" fill="currentColor" stroke="none" /></svg>);
export const IconList = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="M7 5.5h9M7 10h9M7 14.5h9" /><path d="M4 5.5h.01M4 10h.01M4 14.5h.01" strokeWidth="2.2" /></svg>);
export const IconReceipt = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="M5 3.5h10v13l-2-1.3-1.7 1.3-1.3-1.3-1.3 1.3L7 15.2 5 16.5v-13z" /><path d="M7.5 7.5h5M7.5 10.5h5" /></svg>);
export const IconChart = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="M3.5 3.5v13h13" /><path d="M6 13l3.5-4 3 2.5L16.5 6" /></svg>);
export const IconSliders = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="M4 6h7M15 6h1M4 14h1M9 14h7" /><circle cx="13" cy="6" r="2" /><circle cx="7" cy="14" r="2" /></svg>);
export const IconMenu = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="M3.5 6h13M3.5 10h13M3.5 14h13" /></svg>);
export const IconMore = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="M5 10h.01M10 10h.01M15 10h.01" strokeWidth="2.4" /></svg>);
export const IconPlus = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="M10 4.5v11M4.5 10h11" /></svg>);
export const IconAlert = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="M10 3.5l7 12.5H3L10 3.5z" /><path d="M10 8.5v3.2M10 14h.01" /></svg>);
export const IconPause = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="M7.5 5v10M12.5 5v10" /></svg>);
export const IconThermo = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="M8.5 11.6V4.5a1.5 1.5 0 0 1 3 0v7.1a3.2 3.2 0 1 1-3 0z" /><path d="M10 9v4.2" /></svg>);
export const IconPulse = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="M3 10h3l2-4 4 8 2-4h3" /></svg>);
export const IconShieldless = IconRails;
