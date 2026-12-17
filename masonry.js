/**
 * @typedef {Object} counter
 * @property {number} height
 * @property {number} count
 */

/**
 * @param {string} var_name 
 * @param {HTMLElement} ele 
 * @returns {number}
 */
function get_css_var_in_pixel(var_name, ele = document.documentElement) {
    const temp = document.createElement("div");
    // set a length property to the variable
    temp.style.maxWidth = `var(${var_name})`;
    ele.appendChild(temp);
    const px = parseFloat(getComputedStyle(temp).maxWidth) || 10;
    ele.removeChild(temp);
    return px;
}

/**
 * @param {string} selector 
 * @param {number} column_count 
 */
function masonry(selector, column_count) {
    // height tracker
    /** @type {counter[]} */
    const columns = [];
    for (let i = 0; i < column_count; ++i) {
        columns[i] = {
            height: 0,
            count: 0
        }
    }

    // get grid gap
    const gap = get_css_var_in_pixel("--gap");

    // get block width
    /** @type {HTMLElement} */
    const container = document.querySelector(selector);
    const block_width = (container.getBoundingClientRect().width - gap) / column_count;

    // set parent position
    container.style.position = "relative";
    container.style.setProperty("--max_width", `${block_width}px`);

    // get items
    /** @type {NodeListOf<HTMLElement>} */
    const items = document.querySelectorAll(`${selector} > *`);
    if (items.length === 0) {
        return;
    }
    for (const ele of items) {
        // get shortest column
        let min_height = columns[0].height,
            min_column = 0;
        for (let col = 1; col < column_count; ++col) {
            if (columns[col].height < min_height) {
                min_height = columns[col].height;
                min_column = col;
            }
        }
        // assign coords
        ele.style.top = `${Math.round(min_height + columns[min_column].count * gap)}px`;
        ele.style.left = `${Math.round(min_column * block_width)}px`;
        columns[min_column].height += ele.getBoundingClientRect().height;
        columns[min_column].count++;
    }
    // add an element at the bottom for gap
    container.innerHTML += `<div style="position: absolute; height: ${gap}px; width: 1px; top: ${Math.max(...columns.map(x => x.height + x.count * gap))}px"></div>`;
}

export { masonry };