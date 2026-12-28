import { get, set, del } from 'https://cdn.jsdelivr.net/npm/idb-keyval@6/+esm';
import { masonry } from './masonry.js';

//#region polyfill

//#endregion polyfill

//#region typedef

/**
 * @typedef {Object} leaf
 * @property {string} name
 * - Display name
 * @property {string} url
 * - target URL, have special case (setting)
 * @property {string[]} tag
 * - Optional tags for filtering
 * @property {string} uuid
 * - item UUID
 */

/**
 * @typedef {Object} branch
 * @property {string} name
 * - Display name
 * @property {string[]} tag
 * - Optional tags for filtering
 * @property {string} note
 * - Optional description
 * @property {string} uuid
 * - item UUID
 * @property {"list" | "array"} display
 * - list: vertical, with icons and names
 * - array: horizontal, with icons only
 * @property {(branch | leaf)[]} child
 */

/**
 * @typedef {Object} tree
 * @property {string} name
 * - Display name
 * @property {string} uuid
 * - profile UUID
 * @property {string[]} hidden_tag
 * - tags thats set to be hidden on this profile
 * @property {branch[]} branches
 */

//#endregion typedef

//#region variable

// idb
/** @description This stores all profiles of their tree */
const key_tree = "__portal_tree";
/** @description This stores the should-be loaded profile's UUID */
const key_active_profile = "__portal_profile";
const key_icon_prefix = "__portal_icon_";
const key_wallpaper_prefix = "__portal_wallpaper_";

// localstorage
const key_setting_prefix = "__portal_setting_";

// tags
const new_item_tag = "  new";
const system_tag_prefix = "  ";
const max_tag_count = 6;

let link_target = "_blank";

/** @type { {branch: branch, leaf: leaf} } */
const _prototype = {
    branch: {
        name: "New Folder",
        tag: [new_item_tag],
        note: "",
        uuid: null,
        display: "list",
        child: []
    },
    leaf: {
        name: "New Item",
        url: "",
        tag: [new_item_tag],
        uuid: null
    }
}

/** @type {branch[]} */
let tree = [];

let update_suspended = false;

//#endregion variable

window.onload = async () => {
    check_screen_ratio();
    if (navigator.storage?.persist && !(await navigator.storage.persisted())) {
        const persisted = await navigator.storage.persist();
        // TODO: ask user to bookmark or PWA so chromium doesnt hate me
    }

    // load settings
    update_suspended = true;
    document.querySelectorAll(`.setting_item [data-option]`).forEach(n => {
        /** @type {string} */
        const option = n.dataset.option;
        const key = `${key_setting_prefix}${option}`;
        const val = ls(key);
        const source_of_truth = val ? "local_storage" : "html";
        if (n.querySelectorAll(`.radio_option`).length) {
            // is a radio option setting
            if (source_of_truth === "html") {
                ls(key, n.querySelector(`.radio_option.selected`).dataset.value);
            } else {
                n.querySelector(`.radio_option[data-value="${val}"]`).click();
            }
        } else if (n.querySelectorAll(`input`).length) {
            // is an input typed setting
            if (source_of_truth === "html") {
                ls(key, n.querySelector(`input`).value);
            } else {
                n.querySelectorAll(`input`).forEach(n => {
                    n.value = val;
                    n.dispatchEvent(new Event(option.startsWith("css") ? "focusout" : "input", {
                        bubbles: true
                    }));
                });
            }
        } else {
            // doesnt have any, do nothing
        }
    });
    // load wallpaper only if its image (video is loaded above)
    if (ls(`${key_setting_prefix}wallpaper_type`) === "image") {
        await update_wallpaper();
    }
    
    tree = await fetch_tree();
    render_portal();
    update_setting_tag_list();
    document.querySelectorAll(".init").forEach(_ => _.classList.remove("init"));
    update_suspended = false;
}

window.onresize = async () => {
    check_screen_ratio();
    await render_portal();
    await check_wallpaper_video_playback();
    update_manage_move_position();
}

//#region utility

/** Toggles the `is_mobile` class on root */
function check_screen_ratio() {
    const vw = Math.max(document.documentElement.clientWidth || 0, window.innerWidth || 0);
    const vh = Math.max(document.documentElement.clientHeight || 0, window.innerHeight || 0);
    document.querySelector("html").classList.toggle("is_mobile", vw * 1.618033 < vh);
}

/**
 * fetch the url's favicon and return as blob
 * @param {string} url
 * @returns {Promise<Blob>}
 */
async function url_to_blob(url) {
    const target = `https://t3.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=${encodeURIComponent(url)}&size=64`;
    const response = await fetch(`https://proxy.cors.dev/${target}`);
    if (!response.ok) {
        throw new Error(`favicon fetch error - ${response.status}`);
    }
    return await response.blob();
}

/**
 * something close to jQuery $(document).on()
 * @param {string} event 
 * @param {string} selector 
 * @param {(node: Element, event: Event) => void} func 
 */
function doc_on(event, selector, func) {
    document.addEventListener(event, e => {
        if (e.target instanceof Element) {
            const target = e.target.closest(selector);
            if (target) {
                func(target, e);
            }
        }
    })
}

/**
 * get, set and delete local storage item
 * @param {string} key 
 * @param {any} val 
 * @returns {string | void}
 */
function ls(key, val = null) {
    switch (val) {
        case null: {
            return localStorage.getItem(key);
        }
        case undefined: {
            localStorage.removeItem(key);
            break;
        }
        default: {
            if (typeof val !== "string") {
                val = val.toString();
            }
            localStorage.setItem(key, val);
        }
    }
}

/**
 * @param {string?} uuid - the profile uuid should be loaded
 * @returns {Promise<branch[]>}
 */
async function fetch_tree(uuid = undefined) {
    /** @type {tree[]} */
    const all_trees = await get(key_tree) ?? [];
    if (!uuid) {
        // get idb key if param is not available
        uuid = await get(key_active_profile) ?? crypto.randomUUID();
    }
    const output = all_trees.find(t => t.uuid === uuid);
    if (!output) {
        // make that uuid a thing if that's not the case
        // this is basically only ran for initialisation
        all_trees.push({
            name: "default",
            uuid: uuid,
            hidden_tag: [],
            branches: []
        });
        await set(key_active_profile, uuid);
        await set(key_tree, all_trees);
        return [];
    }
    return output.branches;
}

/**
 * @description Saves the current tree to indexDB.
 */
async function commit_tree() {
    // get the current tree
    /** @type {tree[]} */
    const all_trees = await get(key_tree);
    const uuid = await get(key_active_profile);
    all_trees.find(t => t.uuid === uuid).branches = tree;
    await set(key_tree, all_trees);
}

/**
 * Return how nested the node given is.
 * @param {branch} node 
 * @returns {number}
 */
function get_depth_as_parent(node) {
    const branches = node.child.filter(child => child?.child);
    return branches?.length ? 1 + Math.max(...branches.map(get_depth_as_parent)) : 1;
}

/**
 * Return the depth from root to the given node.
 * @param {string} uuid 
 * @returns {number}
 */
function get_depth_as_node(uuid) {
    /**
     * @param {(branch | leaf)[]} nodes 
     * @returns {number | undefined}
     */
    function _(nodes) {
        for (const node of nodes) {
            if (node.uuid === uuid) {
                return 0;
            }
            if (typeof node?.url === "string") {
                continue;
            }
            const result = _(node.child);
            if (typeof result === "number") {
                return result + 1;
            }
        }
    }
    return _(tree);
}

/**
 * Recursively find the requested UUID in tree.
 * @param {string} uuid - the UUID querying.
 * @param {(branch | leaf)[]} nodes - where the search starts.
 * @returns {branch | leaf | undefined}
 */
function get_node_by_uuid(uuid, nodes = tree) {
    for (const _c of nodes) {
        if (_c.uuid === uuid) {
            return _c;
        }
        if (typeof _c?.url === "string") {
            continue;
        }
        const result = get_node_by_uuid(uuid, _c.child);
        if (result) {
            return result;
        }
    }
    return undefined;
}

/**
 * Get all unique tags in the entire tree.  
 * Note that tags starting with `  ` are system tags and not included.
 * @returns {string[]}
 */
function get_all_tags() {
    /**
     * @param {(branch | leaf)[]} nodes 
     * @returns {string[]}
     */
    function drill(nodes) {
        let cur = [];
        for (const node of nodes) {
            cur = [...cur, ...node.tag, ...drill(node?.child ?? [])];
        }
        return cur;
    }
    return [...new Set(drill(tree))].filter(t => !t.startsWith(system_tag_prefix));
}

// Source - https://stackoverflow.com/a/6234804
// Posted by bjornd, modified by community. See post 'Timeline' for change history
// Retrieved 2026-12-01, License - CC BY-SA 4.0

/**
 * @param {string} unsafe 
 * @returns {string}
 */
const escape_html = unsafe => {
    return unsafe
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#039;");
};

/**
 * Return if the node is applicable for array display.
 * @param {branch} node 
 * @returns {boolean}
 */
function check_display_method(node) {
    if (typeof node?.url === "string") {
        return false;
    }
    for (const child of node.child) {
        if (typeof child?.url !== "string") {
            return false;
        }
    }
    return true;
}

/**
 * Get the parent array of the given uuid's node.
 * @param {string} uuid 
 * @returns {(branch | leaf)[]}
 */
function get_uuid_parent_array(uuid) {
    /**
     * @param {(branch | leaf)[]} nodes 
     */
    function the_finding_part(nodes) {
        for (const child of nodes) {
            if (child.uuid === uuid) {
                return nodes;
            }
            if (typeof child?.url !== "string") {
                const result = the_finding_part(child.child);
                if (result) {
                    return result;
                }
            }
        }
    }

    return the_finding_part(tree);
}

/**
 * Delete a node with a given uuid
 * @param {string} uuid - the uuid of the node you want to delete. 
 * @returns {boolean} if deleted successfully
 */
function delete_node(uuid) {
    const nodes = get_uuid_parent_array(uuid);
    const index = nodes.findIndex(n => n.uuid === uuid);
    if (index === -1) {
        return false;
    }
    return nodes.splice(index, 1).length === 1;
}

/** @type {Map<string, string>} - Map<uuid, url> */
const object_url = new Map()
/**
 * Gets a uuid's icon as ready-to-use HTML string.
 * @param {leaf | tree} uuid 
 * @param {string?} fallback_name - use the first character of this string if blob not found
 * @returns {Promise<string>}
 */
async function get_icon_by_uuid(uuid, fallback_name = undefined) {
    // use indexDB blob for normal case
    /** @type { Blob | undefined } */
    const blob = await get(`${key_icon_prefix}${uuid}`);
    if (blob === undefined || !(blob instanceof Blob) || !blob.size) {
        if (fallback_name) {
            return [...fallback_name][0];
        } else {
            return `<div class="icon _custom" style="--icon: var(--icon-default)"></div>`;
        }
    } else {
        if (!object_url.has(uuid)) {
            object_url.set(uuid, URL.createObjectURL(blob));
        }
        const return_str = `<image class="icon" src="${object_url.get(uuid)}"></image>`;
        return return_str;
    }
}

/**
 * Update the controller's position to follow the actual node.
 * @param {string?} uuid 
 */
function update_manage_move_position(uuid) {
    if (!uuid) {
        uuid = document.querySelector("#manage_main").dataset.selected;
        if (uuid === "root") {
            return;
        }
    }
    const controller = document.querySelector(`#manage_move_container`);
    const node_rect = document.querySelector(`#manage_main > [data-uuid="${uuid}"]`).getBoundingClientRect();
    const main_rect = document.querySelector(`#manage_main`).getBoundingClientRect();
    const off_screen = (node_rect.bottom - node_rect.height * 0.5 < main_rect.top) ||
                       (node_rect.top    + node_rect.height * 0.5 > main_rect.bottom);
    controller.classList.toggle("hidden", off_screen);
    if (off_screen) {
        return;
    }
    const manager_rect = document.querySelector(`#manage`).getBoundingClientRect();
    controller.style.top = `${-manager_rect.top + node_rect.top + node_rect.height * 0.5}px`;
    controller.style.left = `${-manager_rect.left + node_rect.left}px`;
}

/**
 * Update the state of the move up and down button. 
 * @param {string} uuid 
 */
function update_manage_move(uuid) {
    const controller = document.querySelector(`#manage_move_container`);
    controller.classList.toggle("hidden", uuid === "root");
    if (uuid === "root") {
        return;
    }
    update_manage_move_position(uuid);
    // check if the button can be pressed
    const parent_array = get_uuid_parent_array(uuid);
    const index = parent_array.findIndex(n => n.uuid === uuid);
    document.querySelector(`#manage_move_container > [data-value="up"]`).classList.toggle("disabled", index === 0);
    document.querySelector(`#manage_move_container > [data-value="down"]`).classList.toggle("disabled", index === parent_array.length - 1);
}

/**
 * @param {"image/*" | "video/*"} type
 * @return {Promise<blob>}
 */
async function prompt_file(type) {
    return new Promise((resolve) => {
        const input = document.createElement("input");
        input.type = "file";
        input.accept = type;
        input.hidden = true;
        document.body.appendChild(input);

        input.addEventListener("change", () => {
            const file = input.files?.[0] ?? null;
            input.remove();
            resolve(file);
        }, { once: true });

        input.addEventListener("cancel", () => {
            input.remove();
            resolve(null);
        }, { once: true });

        input.click();
    });
}

async function prompt_image_icon() {
    const file = await prompt_file("image/*");

    if (!file) {
        return;
    }
    if (!file.type.startsWith("image/")) {
        throw new Error("selected file not an image");
    }

    const image = await createImageBitmap(file);

    try {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 64;

        const context = canvas.getContext("2d");
        if (!context) {
            throw new Error("canvas is unavailable");
        }

        // fit mode
        const scale = Math.min(64 / image.width, 64 / image.height);
        const width = image.width * scale;
        const height = image.height * scale;
        const x = (64 - width) / 2;
        const y = (64 - height) / 2;

        // nearest-neighbour for pixelated(-ish) icons
        context.imageSmoothingEnabled = image.width >= 32 && image.height >= 32;
        if (context.imageSmoothingEnabled) {
            context.imageSmoothingQuality = "high";
        }

        context.drawImage(image, x, y, width, height);

        return await new Promise((resolve, reject) => {
            canvas.toBlob(
                blob => blob ? resolve(blob) : reject(new Error("image export failed")),
                "image/png"
            );
        });
    } finally {
        image.close();
    }
}

/**
 * Encode a blob into json-safe Base64 string
 * @param {Blob} blob 
 * @returns {Promise<string>}
 */
async function blob_to_string(blob) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
    });
}

let wallpaper_url = null;
let check_wallpaper_interval;
/**
 * Update wallpaper to current setting.  
 * If type is not provided, it will be read from localstorage.
 * @param {"image" | "video" | undefined} type 
 */
async function update_wallpaper(type) {
    if (!type) {
        type = ls(`${key_setting_prefix}wallpaper_type`);
    }

    /** @type {Blob | undefined} */
    const blob = await get(`${key_wallpaper_prefix}${type}`);

    if (!blob) {
        return;
    }

    URL.revokeObjectURL(wallpaper_url);
    wallpaper_url = URL.createObjectURL(blob);
    switch (type) {
        case "image": {
            document.querySelector(`#wallpaper`).innerHTML = `<img src="${wallpaper_url}">`;
            break;
        }
        case "video": {
            const autoplay = ls(`${key_setting_prefix}wallpaper_opacity`) === "0" ? "" : "autoplay ";
            document.querySelector(`#wallpaper`).innerHTML = 
            `<video ${autoplay}loop muted playsinline>
                <source src="${wallpaper_url}" type="video/mp4">
            </video>`;
            clearInterval(check_wallpaper_interval);
            setTimeout(() => {
                check_wallpaper_interval = setInterval(check_wallpaper_video_playback, 1000);
            }, 2000);
            break;
        }
        default: {
            // cant imagine what can lead here but just in case
            URL.revokeObjectURL(url);
        }
    }

}

/**
 * Check if the video wallpaper is playing correctly; if not, reload it.
 * @returns {Promise<void>}
 */
async function check_wallpaper_video_playback() {
    /** @type {HTMLVideoElement]} */
    const video = document.querySelector(`#wallpaper > video`);
    if (!video || document.hidden || video.paused) {
        return;
    }

    const before = video.getVideoPlaybackQuality().totalVideoFrames;

    await new Promise(resolve => setTimeout(resolve, 100));

    if (document.hidden) {
        return;
    }

    const after = video.getVideoPlaybackQuality().totalVideoFrames;

    if (before === after) {
        await update_wallpaper("video");
    }
}

//#endregion utility

//#region portal

async function render_portal() {
    // get profile items
    /** @type {tree[]} */
    const profiles = await get(key_tree);

    const system_block = {
        name: "",
        note: "",
        display: "list",
        uuid: "_base",
        child: [
            {
                name: "Setting",
                url: "::setting",
                uuid: "icon::setting"
            },
            {
                name: "Edit Portal Items",
                url: "::manage",
                uuid: "icon::edit"
            },
            {
                name: "Profile/Import/Export",
                url: "::profile",
                uuid: "icon::masks"
            }
        ]
    };

    if (profiles.length > 1) {
        system_block.child.push({
            name: "Profile",
            note: "",
            display: "array",
            uuid: "uuid::profile",
            child: profiles.map(p => {
                return {
                    name: p.name,
                    url: "::change_profile",
                    uuid: p.uuid
                }
            })
        });
    }

    // add setting display as the first item
    /** @type {branch[]} */
    const render_tree = [system_block, ...tree];

    // calculate column when needed
    let columns = Number(ls(`${key_setting_prefix}portal_columns`));
    if (isNaN(columns) || columns === 0) {
        // either no property (NaN) or auto (0, default)
        const vw = Math.max(document.documentElement.clientWidth || 0, window.innerWidth || 0);
        const vh = Math.max(document.documentElement.clientHeight || 0, window.innerHeight || 0);
        // yes, magic number
        columns = Math.max(1, Math.round((vw / vh) * 2.1));
    }

    const do_array_tooltip = ls(`${key_setting_prefix}array_tooltip`) === "true";

    const _uuid = await get(key_active_profile);
    const hidden_tags = new Set(profiles.find(t => t.uuid === _uuid).hidden_tag);
    const showing_tags = new Set(get_all_tags().filter(t => !hidden_tags.has(t)));
    const hide_tag_setting = ls(`${key_setting_prefix}tag_hiding`);
    /**
     * @param {branch | leaf} node 
     * @returns {boolean}
     */
    function should_display(node) {
        return (hide_tag_setting === "false"
         || (node?.tag?.length ?? 0) === 0
         || hide_tag_setting === "maybe" && node.tag.some(t => showing_tags.has(t))
         || hide_tag_setting === "true" && !node.tag.some(t => hidden_tags.has(t)));
    }

    /**
     * @param {branch} node
     * @param {number} remain_depth
     * @param {number} cur_depth
     * @returns {Promise<string>}
     */
    async function drill_branch(node, remain_depth, cur_depth = 0) {
        if (!should_display(node)) {
            return "";
        }
        const use_list = node.display === "list";
        let _new_html = 
        `<div class="masonry_block" style="--remain-depth: ${remain_depth}; --cur-depth: ${cur_depth};">
            ${node.name ? `<div class="masonry_title">${escape_html(node.name)}</div>` : ""}
            ${node.note ? `<div class="masonry_note">${escape_html(node.note)}</div>` : ""}
            <div class="masonry_list ${use_list ? "_list" : "_array"}">`;
        for (const child of node.child) {
            if (typeof child?.url === "string") {
                // is leaf
                _new_html += await drill_leaf(child, use_list);
            } else {
                // is branch
                _new_html += await drill_branch(child, remain_depth - 1, cur_depth + 1);
            }
        }
        _new_html += 
           `</div>
        </div>`;
        return _new_html;
    }

    /**
     * @param {leaf} node 
     * @param {boolean} show_name
     * @returns {Promise<string>}
     */
    async function drill_leaf(node, show_name) {
        if (!should_display(node)) {
            return "";
        }
        /** @type {string} */
        let icon_html;
        const is_profile = node.url === "::change_profile";
        // process custom icon class
        if (node.uuid.startsWith("icon::")) {
            const icon_name = node.uuid.replace("icon::", "");
            icon_html = `<div class="icon _custom" style="--icon: var(--icon-${icon_name})"></div>`;
        } else {
            icon_html = await get_icon_by_uuid(node.uuid, is_profile ? node.name : undefined);
        }

        const tooltip = (do_array_tooltip && !show_name) ? ` data-name="${escape_html(node.name)}"` : "";
        const uuid = is_profile ? ` data-uuid="${node.uuid}"` : "";

        return (
        `<div class="masonry_link"${tooltip}${uuid}>
            <a href="${node.url}" target="${link_target}">
                ${icon_html}
                ${show_name ? `<span>${escape_html(node.name)}</span>` : ""}
            </a>
        </div>`);
    }

    let new_html = ``;
    for (const block of render_tree) {
        const depth = get_depth_as_parent(block);
        new_html += await drill_branch(block, depth);
    }
    document.querySelector("#masonry").innerHTML = new_html;

    setTimeout(masonry("#masonry", columns), 10);
}

doc_on("click", "a", async function(node, e) {
        const pathname = node.getAttribute("href");

        if (!pathname?.startsWith("::")) {
            return;
        }
        e.preventDefault();
        const comp_name = pathname.replace("::", "");
        switch (comp_name) {
            case "setting": {
                document.querySelectorAll(`#setting, #backdrop`).forEach(n => n.classList.remove("hidden"));
                break;
            }
            case "manage": {
                document.querySelectorAll(`#manage, #backdrop`).forEach(n => n.classList.remove("hidden"));
                render_manager();
                // open editor when the selected item is not root
                const uuid = document.querySelector("#manage_main").dataset.selected;
                if (uuid !== "root") {
                    render_editor(uuid);
                }
                break;
            }
            case "profile": {
                document.querySelectorAll(`#profile, #backdrop`).forEach(n => n.classList.remove("hidden"));
                render_profile();
                break;
            }
            case "change_profile": {
                const new_profile_uuid = node.closest(`[data-uuid]`).dataset.uuid;
                await set(key_active_profile, new_profile_uuid);
                tree = await fetch_tree(new_profile_uuid);
                render_portal();
                await update_setting_tag_list();
            }
        }
    }
);

doc_on("click", "#backdrop", function() {
    render_portal();
    document.querySelectorAll(`#backdrop, .popup`).forEach(n => n.classList.add("hidden"));
    document.querySelector(`#profile_eximport_cancel`).click();
});

//#endregion portal

//#region setting

doc_on("click", `[data-option] > .radio_option:not(.selected)`, function(node) {
    const option = node.closest(`[data-option]`).dataset.option;
    const value = node.dataset.value;

    document.querySelectorAll(`[data-option="${option}"] > .selected`).forEach(n => n.classList.remove("selected"));
    node.classList.add("selected");
    ls(`${key_setting_prefix}${option}`, value);

    switch(option) {
        case "tag_hiding": {
            document.querySelectorAll(`.setting_tag_detail`).forEach(n => n.classList.toggle(`hidden`, value === "false"));
            break;
        }
        case "wallpaper_type": {
            update_wallpaper(value);
            break;
        }
        case "wallpaper_display": {
            document.querySelector("#wallpaper").dataset.object_fit = value;
            break;
        }
        case "wallpaper_hide_ui": {
            check_idle_state();
            break;
        }
        case "_css_customise_enable": {
            const enabled = value === "enabled";
            document.querySelectorAll(`.setting_item:has([data-option^="css_"])`).forEach(n => n.classList.toggle("hidden", !enabled));
            if (update_suspended) {
                break;
            }
            const html = document.querySelector("html");
            if (enabled) {
                update_custom_css();
            } else {
                html.removeAttribute("style");
            }
            render_portal();
            break;
        }
    }
});

function update_custom_css() {
    document.querySelectorAll(`[data-option^="css_"] > input`).forEach(commit_setting_css);
}

doc_on("click", `#setting_wallpaper_media_choose`, async function() {
    /** @type {"image" | "video"} */
    const type = document.querySelector(`.setting_item [data-option="wallpaper_type"] > .selected`).dataset.value;
    const file = await prompt_file(`${type}/*`);
    if (!file) {
        return;
    }
    await set(`${key_wallpaper_prefix}${type}`, file);
    update_wallpaper(type);
});

doc_on("click", `#setting_wallpaper_media_clear`, async function() {
    if (!confirm(`Are you sure to remove the current wallpaper?`)) {
        return;
    }
    const type = document.querySelector(`.setting_item [data-option="wallpaper_type"] > .selected`).dataset.value;
    await del(`${key_wallpaper_prefix}${type}`);
    document.querySelector("#wallpaper").innerHTML = "";
});

doc_on("input", `[data-option]:has(input[type="range"]) > input`, function(node) {
    const option = node.closest(`[data-option]`).dataset.option;
    const val = node.value;
    // input doesnt bubble so this will not loop
    document.querySelectorAll(`[data-option="${option}"] > input`).forEach(_ => _.value = val);
    ls(`${key_setting_prefix}${option}`, val);
});

doc_on("input", `[data-option="wallpaper_opacity"] > input`, function(node) {
    const val = node.value;
    if (ls(`${key_setting_prefix}wallpaper_type`) === "video") {
        document.querySelector(`video`)?.[val === "0" ? "pause" : "play"]();
    }
    document.querySelector(`#wallpaper`).style.opacity = `${val}%`;
});

const _wallpaper_hide_ui = {
    is_focused: true,
    is_hovering: true,
    last_result: undefined
};

function check_idle_state() {
    const should_hide = ls(`${key_setting_prefix}wallpaper_hide_ui`) === "true" && 
                        !_wallpaper_hide_ui.is_focused && !_wallpaper_hide_ui.is_hovering;
    if (should_hide === _wallpaper_hide_ui.last_result) {
        return;
    }
    _wallpaper_hide_ui.last_result = should_hide;
    document.querySelector(`#masonry`).classList.toggle("transparent", should_hide);
    document.querySelector(`#wallpaper`).classList.toggle("portal_hidden", should_hide);
}

window.addEventListener("focus", async () => {
    _wallpaper_hide_ui.is_focused = true;
    check_idle_state();
});

window.addEventListener("blur", () => {
    _wallpaper_hide_ui.is_focused = false;
    check_idle_state();
});

document.addEventListener("mouseenter", () => {
    _wallpaper_hide_ui.is_hovering = true;
    check_idle_state();
});

document.addEventListener("mouseleave", () => {
    _wallpaper_hide_ui.is_hovering = false;
    check_idle_state();
});

doc_on("input", `[data-option="portal_columns"] > input`, function(node) {
    const val = node.value;
    ls(`${key_setting_prefix}portal_columns`, val);
});

doc_on("click", `.setting_colour_display`, function(node) {
    node.closest(`.setting_colour`).querySelector(`input[type="color"]`)?.click();
});

/**
 * @param {HTMLElement} container 
 * @param {string} value 
 */
function update_setting_colour(container, value) {
    container.querySelectorAll(`input`).forEach(n => n.value = value);
    container.dataset.value = value;
}

doc_on("input", `.setting_colour > input[type="color"]`, function(node) {
    update_setting_colour(node.closest(`.setting_colour`), node.value);
    node.closest(`.setting_colour`).querySelector(`input[type="text"]`).dispatchEvent(new Event("focusout", {
        bubbles: true
    }));
});

doc_on("focusout", `.setting_colour > input[type="text"]`, function(node) {
    const value = node.value;
    const parent = node.closest(`.setting_colour`);
    // check if valid colour
    if (!/^#?[0-9a-f]{6}$/i.test(value.trim())) {
        alert("Not a valid colour HEX.");
        // revert value
        node.value = parent.dataset.value;
        return;
    }
    update_setting_colour(parent, node.value);
    commit_setting_css(node);
});

doc_on("focusout", `:not(.setting_colour)[data-option^="css_"] > input:is([type="text"], [type="number"])`, commit_setting_css);
doc_on("input", `:not(.setting_colour)[data-option^="css_"] > input[type="range"]`, commit_setting_css);

/**
 * @param {HTMLInputElement} node 
 * @returns 
 */
function commit_setting_css(node) {
    // check if edit is enabled
    if (ls(`${key_setting_prefix}_css_customise_enable`) === "disabled") {
        return;
    }
    const dataset = node.closest(`[data-option]`).dataset;
    const item = dataset.option.replace("css_", "");
    const value = node.value;
    const unit = dataset.unit || "";
    if (!value) {
        document.documentElement.style.removeProperty(`--${item}`);
    } else {
        document.documentElement.style.setProperty(`--${item}`, `${value}${unit}`, "important");
        ls(`${key_setting_prefix}${dataset.option}`, value);
    }
    if (!update_suspended) {
        render_portal();
    }
}

async function update_setting_tag_list() {
    /** @type {tree[]} */
    const all_trees = await get(key_tree);
    /** @type {string} */
    const uuid = await get(key_active_profile);

    const hidden_tags = new Set(all_trees.find(t => t.uuid === uuid).hidden_tag);
    const all_tags = get_all_tags();
    
    let new_html = "";
    for (const tag of all_tags) {
        new_html += 
        `<div class="setting_tag_item${hidden_tags.has(tag) ? "" : " _selected"}" data-value="${tag}">` +
            `<div class="icon"></div>` +
            `<div>${tag}</div>` +
        `</div>`;
    }
    document.querySelector(`#setting_tag_list`).innerHTML = new_html;
}

/**
 * @param {string} tag 
 * @param {boolean?} flag 
 */
async function toggle_tag_list(tag, flag = null) {
    /** @type {tree[]} */
    const all_trees = await get(key_tree);
    /** @type {string} */
    const uuid = await get(key_active_profile);

    const hidden_tags = new Set(all_trees.find(t => t.uuid === uuid).hidden_tag);
    if ((typeof flag === "boolean" && !flag) || hidden_tags.has(tag)) {
        hidden_tags.delete(tag);
    } else {
        hidden_tags.add(tag);
    }
    all_trees.find(t => t.uuid === uuid).hidden_tag = [...hidden_tags];
    await set(key_tree, all_trees);
}

doc_on("click", `.setting_tag_item`, function(node) {
    node.classList.toggle("_selected");
    toggle_tag_list(node.dataset.value, !node.classList.contains("_selected"));
});

//#endregion setting

//#region manager

function manager_update_selected() {
    /** @type {string} 
     * @description the UUID of the selected item/folder */
    const current_selected_uuid = document.querySelector("#manage_main").dataset.selected;

    // reset disable state
    document.querySelectorAll(`#manage_adder > div`).forEach(_ => _.classList.remove("disabled"));

    // deal with root
    if (current_selected_uuid === "root") {
        document.querySelector(`#manager_add_item`).classList.add("disabled");
        return;
    }

    const node = get_node_by_uuid(current_selected_uuid);
    if (!node) {
        console.warn(`node not found, uuid: ${current_selected_uuid}`);
        return;
    }

    // add folder / add iem available checker
    // 1. disable both if an item is being selected
    if (typeof node?.url === "string") {
        // has .url => has to be leaf
        document.querySelectorAll(`#manage_adder > div`).forEach(_ => _.classList.add("disabled"));
    }
    // 2. no more nesting when stack limit reached
    if (get_depth_as_node(current_selected_uuid) > 3) {
        document.querySelector(`#manager_add_folder`).classList.add("disabled");
    }
    // 3. refuse to add a new {type} when theres an unmodified one there
    if (node?.child) {
        if (node.child.filter(c => c?.child && c.tag.some(t => t === new_item_tag)).length) {
            document.querySelector(`#manager_add_folder`).classList.add("disabled");
        }
        if (node.child.filter(c => !(c?.child) && c.tag.some(t => t === new_item_tag)).length) {
            document.querySelector(`#manager_add_item`).classList.add("disabled");
        }
    }
}

function render_manager() {
    /** @type {string} 
     * @description the UUID of the selected item/folder */
    const current_selected_uuid = document.querySelector("#manage_main").dataset.selected;

    /**
     * This helper recursively renders the folder tree.
     * @param {(branch | leaf)[]} nodes - nodes to be added
     * @param {number} depth - how much indentation is needed
     */
    function _drill(nodes, depth = 0) {
        let _new_html = "";
        for (const node of nodes) {
            const _class = node.uuid === current_selected_uuid ? `class="_selected"` : "";
            _new_html += `<div ${_class} style="--depth: ${depth};" data-uuid="${node.uuid}">${escape_html(node.name)}</div>`;

            if (node?.child) {
                _new_html += _drill(node.child, depth + 1);
            }
        }
        return _new_html;
    }

    manager_update_selected();
    // include root into rendering
    document.querySelector(`#manage_main`).innerHTML = _drill([
        {
            name: "root",
            uuid: "root",
            child: tree
        }
    ]);
}

/**
 * Add a new item to the current selected folder
 * @param {"branch" | "leaf"} type 
 */
async function manager_add(type) {
    /** @type {string} 
     * @description the UUID of the selected item/folder */
    const current_selected_uuid = document.querySelector("#manage_main").dataset.selected;
    
    const node = structuredClone(_prototype[type]);
    node.uuid = crypto.randomUUID();

    if (current_selected_uuid === "root") {
        tree.push(node);
    } else {
        /** @type {branch | undefined} */
        const selected_ref = get_node_by_uuid(current_selected_uuid);
        if (!selected_ref || selected_ref?.child === undefined) {
            // should not happen, but if the current block is not a folder
            manager_update_selected();
            return;
        }
        selected_ref.child.push(node);
        selected_ref.tag = selected_ref.tag.filter(tag => tag !== new_item_tag);
        if (type === "branch") {
            // force it to be list.
            selected_ref.display = "list";
        }
    }
    await commit_tree();

    // move focus to the newly added node
    // TODO: make this behind a setting
    document.querySelector("#manage_main").dataset.selected = node.uuid;
    render_editor(node.uuid);
    render_manager();
    update_manage_move(node.uuid);
    document.querySelector(`#manage_main > ._selected`).scrollIntoView(false);
}

doc_on("click", `#manager_add_folder:not(.disabled)`, () => manager_add("branch"));
doc_on("click", `#manager_add_item:not(.disabled)`, () => manager_add("leaf"));

doc_on("click", `#manage_main > :not(._selected)`, (node) => {
    const uuid = node.dataset.uuid;
    document.querySelector("#manage_main").dataset.selected = uuid;
    render_editor(uuid);
    render_manager();
    update_manage_move(uuid);
});

document.addEventListener("scroll", (e) => {
    if (e.target.id === "manage_main") {
        update_manage_move_position();
    }
}, true);

doc_on("click", `#manage_move_container > :not(.disabled)`, function(node) {
    const uuid = document.querySelector("#manage_main").dataset.selected;
    const arr = get_uuid_parent_array(uuid);
    const delta = node.dataset.value === "up" ? -1 : 1;
    const i = arr.findIndex(c => c.uuid === uuid);
    [arr[i], arr[i + delta]] = [arr[i + delta], arr[i]];
    commit_tree();
    render_manager();
    update_manage_move(uuid);
});

//#endregion manager

//#region editor

/**
 * @param {string?} uuid 
 * @returns 
 */
async function render_editor(uuid = undefined) {
    if (uuid === undefined) {
        uuid = document.querySelector("#manage_main").dataset.selected;
    }
    document.querySelector(`#editor`).classList.toggle("hidden", uuid === "root")
    if (uuid === "root") {
        // hide it idk
        return;
    }
    const node = get_node_by_uuid(uuid);
    if (!node) {
        console.warn(`failed to load node. uuid: ${uuid}`);
        return;
    }
    const type = node?.child ? "folder" : "item";
    document.querySelectorAll(".editor_component").forEach(_ => _.classList.remove("hidden"));
    document.querySelectorAll(`.editor_component._not_${type}`).forEach(_ => _.classList.add("hidden"));

    // load current values
    // common
    document.querySelector(`.editor_component[data-type="display"] > input`).value = node.name;
    // tags
    update_tag_list(uuid);
    // exclusive
    if (type === "folder") {
        document.querySelector(`.editor_component[data-type="desc"] > textarea`).value = node.note;
        document.querySelectorAll(`#editor_display_method > .radio_option`).forEach(_ => _.classList.remove("selected"));
        document.querySelector(`#editor_display_method > .radio_option[data-value="${node.display}"]`).classList.add("selected");
        document.querySelector(`#editor_display_method > .radio_option[data-value="array"]`).classList.toggle("disabled", !check_display_method(node));
    } else { // type === "item"
        document.querySelector(`.editor_component[data-type="url"] > input`).value = node.url;
        document.querySelector(`#editor_icon_preview`).innerHTML = await get_icon_by_uuid(node.uuid);
    }
}

/**
 * @param {string?} uuid 
 */
function update_tag_list(uuid = undefined) {
    if (uuid === undefined) {
        uuid = document.querySelector("#manage_main").dataset.selected;
    }
    const tags = get_node_by_uuid(uuid).tag.filter(t => !t.startsWith(system_tag_prefix));
    const unused_tags = get_all_tags().filter(t => !tags.includes(t));
    
    // display existing tags
    let new_html = "";
    for (const tag of tags.map(t => escape_html(t))) {
        new_html += 
            `<div class="tag_item">` + 
                `<span>${tag}</span>` +
                `<div class="tag_remove" data-value="${tag}"></div>` +
            `</div>`;
    }
    document.querySelector(`#editor_tags_display`).innerHTML = new_html;

    // disable add new tags when theres already too much
    const input_node = document.querySelector(`#editor_tags_editor_new`);
    const maxed = tags.length >= max_tag_count;
    input_node.placeholder = maxed ? "Tag count maxed" : "Type to add new...";
    input_node.classList.toggle("disabled", maxed);
    input_node.disabled = maxed;

    // update available "add existing"
    // disable if nothing to add
    const nothing_to_add = unused_tags.length === 0;
    document.querySelector(`#editor_tags_control_exist`).classList.toggle("disabled", nothing_to_add);
    if (nothing_to_add) {
        return;
    }
    new_html = "";
    for (const tag of unused_tags.map(t => escape_html(t))) {
        new_html += `<div class="add_tag_item" data-value="${tag}">${tag}</div>`;
    }
    document.querySelector(`#etce_ddl`).innerHTML = new_html;
}

doc_on("click", `.tag_remove`, async function(ele) {
    const tag = ele.dataset.value;
    const uuid = document.querySelector("#manage_main").dataset.selected;
    const node = get_node_by_uuid(uuid);
    node.tag = node.tag.filter(t => t !== tag);
    update_tag_list(uuid);
    await commit_tree();
    update_setting_tag_list();

    // check if any other nodes has the tag
    const still_exists = new Set(...get_all_tags()).has(tag);
    if (!still_exists) {
        toggle_tag_list(tag, false);
    }
});
doc_on("click", `#editor_tags_control_exist:not(.disabled)`, function() {
    document.querySelector(`#etce_container`).classList.remove("hidden");
    // calc backdrop position
    const backdrop = document.querySelector("#etce_container > .backdrop");
    const container_rect = document.querySelector("#etce_container").getBoundingClientRect();
    backdrop.style.top = `-${container_rect.top}px`;
    backdrop.style.left = `-${container_rect.left}px`;
});
doc_on("click", `#etce_container > .backdrop`, _ => document.querySelector(`#etce_container`).classList.add("hidden"));
doc_on("click", `.add_tag_item`, function(node) {
    // close menu
    document.querySelector(`#etce_container > .backdrop`).click();
    // add item
    const uuid = document.querySelector("#manage_main").dataset.selected;
    get_node_by_uuid(uuid).tag.push(node.dataset.value);
    // update display
    update_tag_list(uuid);
    commit_tree();
    update_setting_tag_list();
});

document.addEventListener("keydown", 
    function(e) {
        if (e.key !== "Enter" || e.isComposing) {
            return;
        }
        const ele = document.activeElement;
        // note: input has to be all caps.
        if (ele.tagName === "INPUT" && ele.type === "text") {
            ele.blur();
        }
    }
)

doc_on("focusout", `.editor_component[data-type="display"] > input`,
    function(input_node) {
        const val = input_node.value;
        if (val.length === 0) {
            alert("Display name cannot be empty.");
            return;
        }
        const node = get_node_by_uuid(document.querySelector("#manage_main").dataset.selected);
        if (node) {
            node.name = val;
            node.tag = node.tag.filter(t => t !== new_item_tag);
            render_manager();
            commit_tree();
        }
    }
)

doc_on("focusout", `.editor_component[data-type="url"] > input`,
    function(input_node) {
        const node = get_node_by_uuid(document.querySelector("#manage_main").dataset.selected);
        if (node) {
            node.url = input_node.value;
            node.tag = node.tag.filter(t => t !== new_item_tag);
            // no need to render
            commit_tree();
        }
    }
)

doc_on("focusout", `.editor_component[data-type="desc"] > textarea`,
    function(textarea_node) {
        const node = get_node_by_uuid(document.querySelector("#manage_main").dataset.selected);
        if (node) {
            node.note = textarea_node.value;
            node.tag = node.tag.filter(t => t !== new_item_tag);
            // no need to render
            commit_tree();
        }
    }
)

// i was like going to dry that but theres only 3, so i guess its fine...?

doc_on("focusout", `#editor_tags_editor_new:not(.disabled)`,
    function(input_node) {
        const uuid = document.querySelector("#manage_main").dataset.selected;
        const node = get_node_by_uuid(uuid);
        if (node) {
            const new_tag = input_node.value.trim();
            // clear input
            input_node.value = "";
            // tag name max length
            if (new_tag.length > 15) {
                alert("Tag name too long!\n(max 15 characters)");
                input_node.focus();
                return;
            }
            // check for empty and repeated
            if (new_tag.length > 0 && !node.tag.some(t => t === new_tag)) {
                node.tag.push(new_tag);
                node.tag = node.tag.filter(t => t !== new_item_tag);
                commit_tree();  
                update_tag_list(uuid);
                update_setting_tag_list();
            }
        }
    }
)

doc_on("click", `#editor_display_method > .radio_option:not(.selected):not(.disabled)`, function(radio_node) {
    document.querySelectorAll(`#editor_display_method > .radio_option`).forEach(_ => _.classList.toggle("selected"));
    const uuid = document.querySelector("#manage_main").dataset.selected;
    const node = get_node_by_uuid(uuid);
    node.display = radio_node.dataset.value;
    node.tag = node.tag.filter(t => t !== new_item_tag);
    commit_tree();
});

doc_on("click", `#editor_icon_fetch`, async function() {
    const uuid = document.querySelector("#manage_main").dataset.selected;
    const node = get_node_by_uuid(uuid);
    /** @type {URL} */
    let url;
    try {
        url = new URL(node?.url);    
    } catch (err) {
        console.warn(`url parse error:\n    url: ${node?.url}\n    err: ${err}`);
        return;
    }
    try {
        const start = performance.now();
        const icon_blob = await url_to_blob(url.toString());
        await set(`${key_icon_prefix}${uuid}`, icon_blob);
        object_url.delete(uuid);
        document.querySelector(`#editor_icon_preview`).innerHTML = await get_icon_by_uuid(node.uuid);
        console.log(`fetch finished, size: ${icon_blob.size}\ntime used: ${performance.now() - start} ms`);
    } catch (err) {
        console.warn(`icon fetch error:\n    uuid: ${uuid}\n     err: ${err}`);
        return;
    }
});

doc_on("click", `#editor_icon_upload`, async function() {
    const uuid = document.querySelector("#manage_main").dataset.selected;
    const blob = await prompt_image_icon();
    if (blob) {
        await set(`${key_icon_prefix}${uuid}`, blob);
        object_url.set(uuid, URL.createObjectURL(blob));
        render_editor();
    }
})

doc_on("click", "#delete", function() {
    const uuid = document.querySelector("#manage_main").dataset.selected;
    const node = get_node_by_uuid(uuid);
    if (!window.confirm(`Are you sure to delete node "${node.name}"?`)) {
        return;
    }
    // get all used uuids (icons)
    const child_uuids = new Set();
    
    /**
     * @param {branch | leaf} node 
     */
    function drill(node) {
        if (typeof node?.url === "string") {
            // only add leaf
            child_uuids.add(node.uuid);
            return;
        }
        for (const child of node.child) {
            // do not add branch because branch doesnt have icon
            drill(child);
        }
    }

    drill(node);

    if (delete_node(uuid)) {
        commit_tree();
        // select root so theres something selected and it hides the editor
        document.querySelector(`#manage_main > [data-uuid="root"]`).click();
        render_manager();
        child_uuids.forEach(u => {
            del(`${key_icon_prefix}${u}`);
            URL.revokeObjectURL(object_url.get(u));
            object_url.delete(u);
        });
    }
});

//#endregion editor

//#region profile

async function render_profile(as_input = true) {
    /** @type {tree[]} */
    const profiles = await get(key_tree);
    const using = await get(key_active_profile);
    let new_html = ``;
    for (const pf of profiles) {
        // check if this profile has a custom icon
        const icon = await get_icon_by_uuid(pf.uuid, pf.name);
        const is_using = using === pf.uuid;
        const name = as_input ? `<input type="text" class="profile_name" value="${pf.name}" placeholder="Input profile name">` : `<div class="profile_name">${pf.name}</div>`;
        new_html += 
            `<div class="profile_item${is_using ? " _using" : ""}${as_input ? "" : " _selection"}" data-uuid="${pf.uuid}">
                <div class="profile_omni" data-action="${as_input ? (is_using ? "" : "delete") : "select"}"></div>
                ${name}
                <div class="profile_icon">${icon}</div>
            </div>`;
    }
    document.querySelector(`#profile_container`).innerHTML = `${new_html}<div>+ Add a New Profile</div>`;
}

doc_on("focusout", `.profile_name:not([readonly])`, async function(node) {
    const uuid = node.closest(".profile_item").dataset.uuid;
    const new_name = node.value;
    /** @type {tree[]} */
    const profiles = await get(key_tree);
    const item = profiles.find(p => p.uuid === uuid);
    // do nothing when not changed
    if (item.name === new_name) {
        return;
    }
    profiles.find(p => p.uuid === uuid).name = new_name;
    await set(key_tree, profiles);
    render_profile();
});

doc_on("click", `.profile_omni[data-action="delete"]`, async function(node) {
    const uuid = node.closest(".profile_item").dataset.uuid;
    /** @type {tree[]} */
    const profiles = await get(key_tree);
    if (!confirm(`Are you sure to delete profile \`${profiles.find(p => p.uuid === uuid).name}\`?`)) {
        return;
    }
    const index = profiles.findIndex(p => p.uuid === uuid);

    // get all using uuids
    const child_uuids = new Set();

    /**
     * @param {(branch | leaf)[]} nodes 
     */
    function _drill(nodes) {
        for (const node of nodes) {
            if (typeof node?.url === "string") {
                child_uuids.add(node.uuid);
            } else {
                _drill(node.child);
            }
        }
    }

    _drill(profiles[index].branches);
    profiles.splice(index, 1);
    await set(key_tree, profiles);
    for (const child_uuid of [...child_uuids]) {
        await del(`${key_icon_prefix}${child_uuid}`);
    }
    render_profile();
});

doc_on("click", `.profile_item._selection`, n => {
    n.querySelector(`.profile_omni`).classList.toggle("selected");
    update_eximport_commit_button();
});

doc_on("click", `.profile_icon`, async function(node) {
    // check if import or export is activated
    if (document.querySelectorAll(`.profile_icon_button.activated`).length) {
        return;
    }
    const uuid = node.closest(".profile_item").dataset.uuid;
    try {
        const blob = await prompt_image_icon();
        if (blob) {
            await set(`${key_icon_prefix}${uuid}`, blob);
            render_profile();
        }
    } catch (err) {
        console.warn(err);
    }
});

doc_on("click", `#profile_container > :last-child`, async function() {
    /** @type {tree[]} */
    const profiles = await get(key_tree);
    profiles.push({
        name: "New Profile",
        uuid: crypto.randomUUID(),
        hidden_tag: [],
        branches: []
    });
    await set(key_tree, profiles);
    render_profile();
});

function update_eximport_commit_button() {
    const ticked_count = document.querySelectorAll(`.profile_omni[data-action="select"].selected`).length;
    // document.querySelectorAll(`#profile_eximport_code, #profile_eximport_json`).forEach(n => n.classList.toggle("disabled", ticked_count === 0));
    document.querySelectorAll(`#profile_eximport_json`).forEach(n => n.classList.toggle("disabled", ticked_count === 0));
}

doc_on("click", `#profile_export:not(.activated)`, function(node) {
    // change button
    document.querySelector(`#profile_export > :last-child`).innerHTML = "Export - Select Profile(s)";
    node.classList.add("_expanded", "activated");
    document.querySelector(`#profile_import`).classList.add("hidden");
    document.querySelectorAll(`.profile_iconless_button, #profile_eximport_icon`).forEach(n => n.classList.remove("hidden"));
    update_eximport_commit_button();

    // update list
    render_profile(false);
});

doc_on("click", `#profile_import:not(.activated)`, function(node) {
    // change button
    document.querySelector(`#profile_import > :last-child`).innerHTML = "Import - Choose Method";
    node.classList.add("_expanded", "activated");
    document.querySelector(`#profile_export`).classList.add("hidden");
    document.querySelectorAll(`.profile_iconless_button`).forEach(n => n.classList.remove("hidden"));
})

async function export_as_json() {
    /** @type {tree[]} */
    const profiles = await get(key_tree);
    // gather ticked items
    /** @type {stringp[]} */
    const selected_profile_uuid = [...document.querySelectorAll(`.profile_omni[data-action="select"].selected`)].map(n => n.closest(`[data-uuid]`).dataset.uuid);
    /** @type { {profiles: tree[], icons: { uuid: string, blob: string }[]} } */
    const export_json = {
        profiles: profiles.filter(p => selected_profile_uuid.some(uuid => p.uuid === uuid)),
        icons: []
    };

    /** @type {Set<string>} */
    const icon_uuid = new Set();

    /**
     * @param {(branch | leaf)[]} nodes 
     */
    function _drill(nodes) {
        for (const node of nodes) {
            if (typeof node?.url === "string") {
                icon_uuid.add(node.uuid);
            } else {
                _drill(node.child);
            }
        }
    }

    if (document.querySelectorAll(`#profile_eximport_icon.selected`).length) {
        for (const profile of profiles) {
            if (selected_profile_uuid.includes(profile.uuid)) {
                _drill(profile.branches);
                // the profile's icon
                icon_uuid.add(profile.uuid);
            }
        }
        for (const uuid of [...icon_uuid]) {
            /** @type {Blob | undefined} */
            const blob = await get(`${key_icon_prefix}${uuid}`);
            if (!blob || !(blob instanceof Blob) || !blob.size) {
                continue;
            }
            export_json.icons.push({
                uuid: uuid,
                blob: await blob_to_string(blob)
            })
        }
    }

    var data_str = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(export_json));
    var download_node = document.createElement('a');
    download_node.setAttribute("href", data_str);
    download_node.setAttribute("download", `profile_export_${new Date().toISOString()}.json`);
    document.body.appendChild(download_node);
    download_node.click();
    download_node.remove();
}

async function import_with_json() {
    /** @type { {profiles: tree[], icons: { uuid: string, blob: string }[]} } */
    const file = await new Promise((resolve, reject) => {
        const input = document.createElement("input");
        input.type = "file";
        input.accept = ".json,application/json";

        input.addEventListener("change", async () => {
            const file = input.files?.[0];
            if (!file) {
                reject(new Error("No file selected."));
                return;
            }

            try {
                resolve(JSON.parse(await file.text()));
            } catch (err) {
                reject(new Error(`Could not parse the file as JSON: ${err.message}`));
            }
        }, { once: true });

        input.click();
    });

    /** @type {tree[]} */
    const profiles = await get(key_tree);

    try {
        const stat = {
            pf_success: 0,
            pf_fail: 0,
            icon: file.icons.length
        };

        for (const profile of file.profiles) {
            if (profiles.find(p => p.uuid === profile.uuid)) {
                stat.pf_fail++;
                continue;
            }
            profiles.push(profile);
            stat.pf_success++;
        }

        for (const icon of file.icons) {
            const blob = await (await fetch(icon.blob)).blob();
            await set(`${key_icon_prefix}${icon.uuid}`, blob);
        }

        await set(key_tree, profiles);
        alert(`Import finished.\n\n${stat.pf_success} profile(s) suceeded.\n${stat.pf_fail} profile(s) already exists.\nAdded ${stat.icon} icon(s).`);
        render_profile();
    } catch (err) {
        console.warn(err);
        alert(`That was not the correct file format, probably.`);
    }
}

doc_on("click", `#profile_eximport_json:not(.disabled)`, async function() {
    // export
    if (document.querySelectorAll(`#profile_export.activated`).length) {
        await export_as_json();
    } else {
        // import
        await import_with_json();
    }
    document.querySelector(`#profile_eximport_cancel`).click();
});

doc_on("click", `#profile_eximport_icon`, n => n.classList.toggle("selected"));

doc_on("click", `#profile_eximport_cancel`, function() {
    document.querySelector(`#profile_export > :last-child`).innerHTML = "Export";
    document.querySelector(`#profile_import > :last-child`).innerHTML = "Import";
    document.querySelectorAll(`.profile_icon_button`).forEach(n => n.classList.remove("_expanded", "activated", "hidden"));
    document.querySelectorAll(`.profile_iconless_button, #profile_eximport_icon`).forEach(n => n.classList.add("hidden"));
    render_profile();
});

//#endregion profile