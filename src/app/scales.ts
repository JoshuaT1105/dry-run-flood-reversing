/** How recorded films turn numbers into bytes. Shared by the exporter and the app. */

/** depth byte = 255 sqrt(depth / FULL_DEPTH) */
export const FULL_DEPTH = 8;

/** harm byte: logarithmic, 1 = HARM_LO and 255 = HARM_HI, in $ per m3; 0 = less than HARM_LO */
export const HARM_LO = 0.1, HARM_HI = 1000;

export const depthOfByte = (b: number) => FULL_DEPTH * (b / 255) ** 2;
export const harmOfByte = (b: number) => (b ? HARM_LO * (HARM_HI / HARM_LO) ** ((b - 1) / 254) : 0);
