/* Where the moon is in its cycle, worked out from its orbit (no internet needed).
 * Formula: Jean Meeus, Astronomical Algorithms, chapter 48. Good to well under 1% of the disc.
 *
 * Returns { angle, lit }: angle is 0 = new, 90 = first quarter, 180 = full, 270 = last quarter,
 * and lit is how much of the disc is bright (0..1).
 */
const moonPhase = (date = new Date()) => {
	const T = (date.getTime() / 86400000 + 2440587.5 - 2451545) / 36525;   // centuries since 2000
	const sin = (degrees) => Math.sin(degrees * Math.PI / 180);
	const D = 297.8501921 + 445267.1114034 * T;    // average angle between moon and sun
	const sun = 357.5291092 + 35999.0502909 * T;   // where each is along its own oval orbit,
	const moon = 134.9633964 + 477198.8675055 * T; // which makes it run a little early or late
	const angle = D + 6.289 * sin(moon) - 2.1 * sin(sun) + 1.274 * sin(2 * D - moon)
		+ 0.658 * sin(2 * D) + 0.214 * sin(2 * moon) + 0.11 * sin(D);
	return { angle: ((angle % 360) + 360) % 360, lit: (1 - Math.cos(angle * Math.PI / 180)) / 2 };
};

if (typeof module !== "undefined") module.exports = { moonPhase };
