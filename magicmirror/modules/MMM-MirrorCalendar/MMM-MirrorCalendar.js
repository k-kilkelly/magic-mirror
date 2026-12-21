/* MMM-MirrorCalendar: click the built-in calendar to switch between the next 7 days and today.
 *
 * It draws nothing itself. It wraps a few methods of the running calendar module, so
 * MagicMirror's own files stay untouched and can be updated.
 */

/* global Module, MM, moment */

Module.register("MMM-MirrorCalendar", {
	defaults: {
		start: "week",       // or "today"
		weekEntries: 6,      // rows before "+ 3 more"
		todayEntries: 6
	},

	notificationReceived (notification) {
		if (notification !== "DOM_OBJECTS_CREATED") return;
		const calendar = MM.getModules().find((m) => m.name === "calendar");
		if (!calendar) return;
		this.view = this.config.start;
		this.wrap(calendar);
		// The wrapper stays when the calendar redraws, and includes the header.
		document.getElementById(calendar.identifier).addEventListener("click", () => {
			this.view = this.view === "week" ? "today" : "week";
			calendar.updateDom(300);
		});
		calendar.updateDom();
	},

	wrap (calendar) {
		const { createEventList, getDom, getHeader } = calendar;
		const relative = calendar.config.getRelative;
		let hiddenCount = 0;

		calendar.getHeader = () => `${getHeader.call(calendar)} · ${this.view === "week" ? "next 7 days" : "today"}`;

		// `limited` is false when the calendar shares its events with other modules. Leave that alone.
		calendar.createEventList = (limited) => {
			if (!limited) return createEventList.call(calendar, limited);
			const maximum = calendar.config.maximumEntries;
			calendar.config.maximumEntries = 1000;   // pick by date first, then cut
			let events;
			try {
				events = createEventList.call(calendar, true);
			} finally {
				calendar.config.maximumEntries = maximum;
			}
			const end = moment().startOf("day").add(this.view === "week" ? 7 : 1, "days");
			events = events.filter((e) => calendar.timestampToMoment(e.startDate).isBefore(end));
			const shown = events.slice(0, this.view === "week" ? this.config.weekEntries : this.config.todayEntries);
			hiddenCount = events.length - shown.length;
			return shown;
		};

		calendar.getDom = () => {
			hiddenCount = 0;
			calendar.config.getRelative = this.view === "today" ? 0 : relative;   // today: times, not "in 3 hours"
			const table = getDom.call(calendar);
			if (calendar.error || !calendar.loaded) return table;
			if (!table.rows.length) {
				table.textContent = this.view === "week" ? "Nothing in the next 7 days" : "Nothing left today";
			} else if (hiddenCount) {
				const cell = table.insertRow().insertCell();
				cell.colSpan = 3;
				cell.className = "dimmed calendar-more";
				cell.textContent = `+ ${hiddenCount} more`;
			}
			return table;
		};
	}
});
