/* The routines on the yoga page. Edit or add your own here.
 *
 * tab: "morning" or "yoga". Each step is [name, seconds, picture, what to do]. The pictures are in
 * poses.js. Two pictures ("cat cow") take turns, and "flip " in front mirrors one, for the other side.
 */

const ROUTINES = [
	{ id: "quick-start", tab: "morning", name: "Quick Start", about: "Water, light and a stretch", steps: [
		["Drink a glass of water", 45, "glass", "You've gone all night without any."],
		["Let in some light", 30, "window", "Open the curtains and look outside."],
		["Big stretch", 30, "reach", "Reach up through your fingertips. Breathe slowly."],
		["Side stretch, right", 20, "sidebend", "One arm over your head. Lean gently."],
		["Side stretch, left", 20, "flip sidebend", "Same again on the other side."],
		["Forward fold", 35, "fold", "Bend your knees as much as you like. Let your head hang."],
		["Stand tall", 30, "mountain", "Roll up slowly. Shoulders down, three deep breaths."],
		["Pick one thing", 30, "list", "What would make today a good day?"]
	] },
	{ id: "full-morning", tab: "morning", name: "Full Morning", about: "Tidy, move, breathe and plan", steps: [
		["Drink a glass of water", 45, "glass", "You've gone all night without any."],
		["Make the bed", 120, "bed", "Done early? Pick Next."],
		["Let in some light", 30, "window", "Open the curtains and look outside."],
		["Cat and cow", 60, "cat cow", "On hands and knees. Breathe out to round your back, in to arch it."],
		["Child's pose", 45, "child", "Sit back on your heels, arms long in front."],
		["Downward dog", 45, "downdog", "Hips high. Bend one knee, then the other."],
		["Forward fold", 30, "fold", "Walk your feet to your hands and hang."],
		["Big stretch", 30, "reach", "Roll up slowly, then reach for the ceiling."],
		["Breathe", 120, "seat", "Sit comfortably. In for 4 counts, out for 6."],
		["Plan the day", 90, "list", "Pick the three things that matter most."]
	] },
	{ id: "breathe", tab: "morning", name: "Calm Start", about: "Sit and breathe before the day begins", steps: [
		["Settle in", 30, "seat", "Sit tall with your hands on your knees. Close your eyes if you like."],
		["Slow breaths", 90, "seat", "In for 4 counts, out for 6."],
		["Notice", 60, "seat", "Let your breath go back to normal. What can you hear and feel?"],
		["Be grateful", 45, "seat", "Think of one good thing from yesterday."],
		["Big stretch", 15, "reach", "Stand up slowly and reach high."]
	] },
	{ id: "sun", tab: "yoga", name: "Sun Salutation", about: "The classic flow, once on each side", steps: ["", "flip "].flatMap((side) => [
		["Mountain", 15, "mountain", "Stand tall, feet under your hips."],
		["Reach up", 10, "reach", "Breathe in and lift your arms."],
		["Forward fold", 15, "fold", "Breathe out and fold from your hips."],
		["Half lift", 10, "halflift", "Breathe in, with a long, flat back."],
		[side ? "Low lunge, left foot back" : "Low lunge, right foot back", 20, `${side}lunge`, "Back knee down, chest lifted."],
		["Plank", 15, "plank", "One straight line. Knees down is fine."],
		["Cobra", 15, "cobra", "Lower down, then lift your chest a little."],
		["Downward dog", 30, "downdog", "Hips up and back. Bend your knees if you need to."],
		["Forward fold", 15, "fold", "Walk your feet to your hands."],
		["Reach up", 10, "reach", "Breathe in and come all the way up."]
	]) },
	{ id: "balance", tab: "yoga", name: "Strong and Steady", about: "Standing poses, so you can watch your form", steps: [
		["Mountain", 30, "mountain", "Weight even on both feet. Shoulders down."],
		["Warrior 2, right", 40, "warrior", "Front knee over your ankle. Arms long."],
		["Warrior 2, left", 40, "flip warrior", "Same again on the other side."],
		["Forward fold", 30, "fold", "Let your head hang."],
		["Tree, right", 40, "tree", "Foot on your calf or thigh, not your knee. Look at one spot."],
		["Tree, left", 40, "flip tree", "Same again. Touch the wall if you wobble."],
		["Side stretch, right", 25, "sidebend", "One arm over your head. Lean gently."],
		["Side stretch, left", 25, "flip sidebend", "Same again on the other side."],
		["Mountain", 30, "mountain", "Stand still and breathe."]
	] },
	{ id: "wind-down", tab: "yoga", name: "Wind Down", about: "Slow floor poses for the evening", steps: [
		["Easy seat", 45, "seat", "Sit tall. Let your breath slow down."],
		["Seated twist, right", 40, "twist", "Turn from your waist, not your neck."],
		["Seated twist, left", 40, "flip twist", "Same again on the other side."],
		["Cat and cow", 60, "cat cow", "Breathe out to round your back, in to arch it."],
		["Child's pose", 60, "child", "Forehead down, arms long."],
		["Seated fold", 60, "seatedfold", "Legs long. Fold only as far as is comfortable."],
		["Bridge", 40, "bridge", "On your back, feet flat. Lift your hips."],
		["Legs up", 90, "legsup", "Rest them on a wall if there's one nearby."],
		["Rest", 120, "rest", "Lie flat and do nothing at all."]
	] }
].map((r) => ({ ...r, steps: r.steps.map(([name, seconds, picture, how]) => ({ name, seconds, picture, how })) }));

if (typeof module !== "undefined") module.exports = { ROUTINES };
