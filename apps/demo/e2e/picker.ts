export const openByClick = () => {
	HTMLInputElement.prototype.showPicker = function () {
		this.click();
	};
};
