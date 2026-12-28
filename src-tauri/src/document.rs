use std::{
    borrow::Cow,
    collections::{HashMap, HashSet, VecDeque},
    ffi::OsString,
    fs,
    io::ErrorKind,
    path::{Component, Path, PathBuf},
    time::UNIX_EPOCH,
};

use ammonia::Builder;
use base64::{engine::general_purpose::STANDARD as BASE64_STANDARD, Engine as _};
use percent_encoding::percent_decode_str;
use pulldown_cmark::{html, Alignment, CodeBlockKind, CowStr, Event, Options, Parser, Tag, TagEnd};
use serde::Serialize;

use crate::document_parts::{parse_document_parts, render_front_matter_to_safe_html};
use crate::placeholders::{Placeholders, Slot};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadedDocument {
    pub path: Option<String>,
    pub navigation_root: Option<String>,
    pub file_name: Option<String>,
    pub html: Option<String>,
    pub error: Option<String>,
    /// See `document_version`. `None` when the file was missing.
    pub version: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkedDocument {
    pub document: LoadedDocument,
    pub fragment: Option<String>,
}

impl LoadedDocument {
    fn empty() -> Self {
        Self {
            path: None,
            navigation_root: None,
            file_name: None,
            html: None,
            error: None,
            version: None,
        }
    }

    fn loaded(path: &Path, navigation_root: Option<&Path>, html: String) -> Self {
        Self {
            path: Some(path.display().to_string()),
            navigation_root: navigation_root.map(path_to_string),
            file_name: Some(file_name(path)),
            html: Some(html),
            error: None,
            version: None,
        }
    }

    fn failed(path: &Path, navigation_root: Option<&Path>, error: String) -> Self {
        Self {
            path: Some(path.display().to_string()),
            navigation_root: navigation_root.map(path_to_string),
            file_name: Some(file_name(path)),
            html: None,
            error: Some(error),
            version: None,
        }
    }

    fn with_version(self, version: Option<String>) -> Self {
        Self { version, ..self }
    }
}

/// Changes whenever the file is written, so the reader can tell that the
/// document it shows is out of date. `None` when the file cannot be found or is
/// not one that `reload_markdown_file` accepts.
pub fn document_version(path: &Path, launch_path: Option<&Path>) -> Option<String> {
    can_reload(path, launch_path)
        .then(|| file_version(path))
        .flatten()
}

fn can_reload(path: &Path, launch_path: Option<&Path>) -> bool {
    is_markdown_path(path) || launch_path == Some(path)
}

fn file_version(path: &Path) -> Option<String> {
    let metadata = fs::metadata(path).ok()?;
    let modified = metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |duration| duration.as_nanos());
    Some(format!("{modified}-{}", metadata.len()))
}

pub fn load_initial_document_from_arg(arg: Option<OsString>) -> LoadedDocument {
    match arg {
        Some(path) => load_markdown_file(PathBuf::from(path)),
        None => LoadedDocument::empty(),
    }
}

pub fn load_markdown_file(path: PathBuf) -> LoadedDocument {
    let navigation_root = navigation_root_for_document_path(&path);
    load_markdown_file_with_navigation_root(path, navigation_root)
}

fn load_markdown_file_with_navigation_root(
    path: PathBuf,
    navigation_root: Option<PathBuf>,
) -> LoadedDocument {
    // Taken before reading, so a write during the read counts as a later change.
    let version = file_version(&path);
    let document = match fs::read_to_string(&path) {
        Ok(markdown) => {
            let html = render_markdown_file_to_safe_html(&markdown, &path);
            LoadedDocument::loaded(&path, navigation_root.as_deref(), html)
        }
        Err(error) => LoadedDocument::failed(
            &path,
            navigation_root.as_deref(),
            read_error_message(&path, error),
        ),
    };
    document.with_version(version)
}

pub fn load_dropped_markdown_file(path: PathBuf) -> LoadedDocument {
    let navigation_root = navigation_root_for_document_path(&path);
    if !is_markdown_path(&path) {
        return unsupported_document(&path, navigation_root.as_deref());
    }

    load_markdown_file_with_navigation_root(path, navigation_root)
}

/// Reads an open document again, keeping the folder its links may reach. Only
/// the file named at launch may have another extension.
pub fn reload_markdown_file(
    path: PathBuf,
    navigation_root: Option<PathBuf>,
    launch_path: Option<&Path>,
) -> LoadedDocument {
    if !can_reload(&path, launch_path) {
        return unsupported_document(&path, navigation_root.as_deref());
    }

    // A file that was missing at first had no folder to resolve links in.
    let navigation_root = navigation_root.or_else(|| navigation_root_for_document_path(&path));
    load_markdown_file_with_navigation_root(path, navigation_root)
}

fn unsupported_document(path: &Path, navigation_root: Option<&Path>) -> LoadedDocument {
    LoadedDocument::failed(
        path,
        navigation_root,
        format!(
            "Only .md and .markdown files can be opened here. {} was not opened.",
            path.display()
        ),
    )
}

pub fn load_linked_markdown_file(
    current_path: PathBuf,
    navigation_root: PathBuf,
    href: String,
) -> LinkedDocument {
    match resolve_linked_markdown_path(&current_path, &navigation_root, &href) {
        Ok(resolved) => LinkedDocument {
            document: load_markdown_file_with_navigation_root(
                resolved.path,
                Some(resolved.navigation_root),
            ),
            fragment: resolved.fragment,
        },
        Err(error) => LinkedDocument {
            document: LoadedDocument::failed(&current_path, Some(&navigation_root), error),
            fragment: None,
        },
    }
}

fn render_markdown_file_to_safe_html(source: &str, document_path: &Path) -> String {
    render_document_with_document_path(source, Some(document_path))
}

#[cfg(test)]
fn render_markdown_to_safe_html(markdown: &str) -> String {
    render_markdown_body_to_safe_html(markdown, None)
}

#[cfg(test)]
fn render_document_to_safe_html(source: &str) -> String {
    render_document_with_document_path(source, None)
}

fn render_document_with_document_path(source: &str, document_path: Option<&Path>) -> String {
    // Some editors start UTF-8 files with a byte order mark, which is not text.
    let source = source.strip_prefix('\u{feff}').unwrap_or(source);
    let parts = parse_document_parts(source);
    debug_assert_eq!(parts.markdown, &source[parts.markdown_start..]);

    let mut safe_html = render_front_matter_to_safe_html(parts.front_matter.as_ref());
    safe_html.push_str(&render_markdown_body_to_safe_html(
        parts.markdown,
        document_path,
    ));
    safe_html
}

fn render_markdown_body_to_safe_html(markdown: &str, document_path: Option<&Path>) -> String {
    let mut placeholders = Placeholders::new();
    let mut table_alignments = TableAlignmentRewriter::new();
    let mut heading_ids = HeadingIdRewriter::new(collect_heading_ids(markdown));
    let mut text_direction = TextDirectionRewriter::new();
    let mut rendered = String::new();

    {
        let parser = Parser::new_ext(markdown, markdown_options()).flat_map(|event| {
            let event = table_alignments.rewrite_event(event, &mut placeholders);
            let event = heading_ids.rewrite_event(event, &mut placeholders);
            let event = rewrite_task_list_marker(event, &mut placeholders);
            let event = rewrite_mermaid_code_block(event, &mut placeholders);
            let event = text_direction.rewrite_event(event);
            rewrite_math(event, &mut placeholders)
        });
        html::push_html(&mut rendered, parser);
    }

    let safe_html = sanitize_rendered_html(&rendered, &placeholders, document_path);
    placeholders.apply(&safe_html)
}

fn sanitize_rendered_html(
    rendered: &str,
    placeholders: &Placeholders,
    document_path: Option<&Path>,
) -> String {
    let table_cell_classes = placeholders.allowed_attribute_values(&[Slot::TableCellClass]);
    let code_classes = placeholders.allowed_attribute_values(&[Slot::CodeLanguage]);
    let span_classes =
        placeholders.allowed_attribute_values(&[Slot::MathClass, Slot::TaskListMarker]);
    let token_prefix = placeholders.token_prefix().to_string();
    let image_base_dir = document_path.and_then(canonical_document_dir);
    let mut builder = Builder::default();

    builder.add_allowed_classes("th", &table_cell_classes);
    builder.add_allowed_classes("td", &table_cell_classes);
    builder.add_allowed_classes("code", &code_classes);
    builder.add_allowed_classes("span", &span_classes);

    builder.add_tag_attributes("p", ["align"]);
    builder.add_tag_attributes("div", ["align"]);
    for tag in ["h1", "h2", "h3", "h4", "h5", "h6"] {
        builder.add_tag_attributes(tag, ["align"]);
    }

    builder.add_generic_attributes(["dir", "id"]);
    builder.add_tag_attributes("a", ["name"]);

    // Runs after the sanitizer's URL checks, so Markdown and raw HTML images
    // both reach it only with a source that is already safe to keep.
    builder.attribute_filter(
        move |element, attribute, value| match (element, attribute) {
            ("img", "src") => Some(image_source(image_base_dir.as_deref(), value)),
            (_, "dir") => text_direction_attribute(value),
            // A heading's own token. Malformed raw HTML before a heading can pull
            // the token onto another element, where it is dropped.
            ("h1" | "h2" | "h3" | "h4" | "h5" | "h6", "id") if value.starts_with(&token_prefix) => {
                Some(value.into())
            }
            (_, "id") | ("a", "name") if value.contains(&token_prefix) => None,
            (_, "id") | ("a", "name") => authored_anchor(value),
            ("p" | "div" | "h1" | "h2" | "h3" | "h4" | "h5" | "h6", "align") => {
                text_alignment_attribute(value)
            }
            _ => Some(value.into()),
        },
    );

    builder.clean(rendered).to_string()
}

/// Gives top-level Markdown blocks HTML `dir="auto"`, so each block takes its
/// base direction from its first strong character (Unicode bidi rules P2-P3),
/// following common rendered-Markdown practice.
///
/// Blockquotes, lists, and tables resolve one direction for their whole
/// contents, and nested blocks inherit it. HTML `dir="auto"` skips descendants
/// that carry their own `dir`, so giving nested paragraphs `dir="auto"` would
/// leave their container without text to resolve from. Code, math, and diagrams
/// are kept left-to-right by CSS.
///
/// An explicit `dir="ltr"` or `dir="rtl"` on authored raw HTML around Markdown,
/// such as a `<div dir="rtl">` wrapper, wins over detection: blocks inside it
/// inherit the authored direction instead of resolving their own.
struct TextDirectionRewriter {
    container_depth: usize,
    authored_scope: AuthoredDirectionScope,
}

impl TextDirectionRewriter {
    fn new() -> Self {
        Self {
            container_depth: 0,
            authored_scope: AuthoredDirectionScope::default(),
        }
    }

    fn rewrite_event<'a>(&mut self, event: Event<'a>) -> Event<'a> {
        let resolves_own_direction =
            self.container_depth == 0 && !self.authored_scope.is_explicit();

        match &event {
            Event::Html(html) | Event::InlineHtml(html) => {
                self.authored_scope.scan(html);
                return event;
            }
            Event::End(TagEnd::HtmlBlock) => {
                self.authored_scope.end_html_block();
                return event;
            }
            Event::Start(Tag::BlockQuote(_) | Tag::List(_) | Tag::Table(_)) => {
                self.container_depth += 1;
            }
            Event::End(TagEnd::BlockQuote(_) | TagEnd::List(_) | TagEnd::Table) => {
                self.container_depth = self.container_depth.saturating_sub(1);
            }
            _ => {}
        }

        if !resolves_own_direction {
            return event;
        }

        match event {
            Event::Start(Tag::Paragraph) => Event::Html(CowStr::from("<p dir=\"auto\">")),
            Event::Start(Tag::Heading {
                level,
                id,
                classes,
                mut attrs,
            }) => {
                attrs.push((CowStr::from("dir"), Some(CowStr::from("auto"))));
                Event::Start(Tag::Heading {
                    level,
                    id,
                    classes,
                    attrs,
                })
            }
            Event::Start(Tag::BlockQuote(None)) => {
                Event::Html(CowStr::from("\n<blockquote dir=\"auto\">\n"))
            }
            Event::Start(Tag::List(None)) => Event::Html(CowStr::from("\n<ul dir=\"auto\">\n")),
            Event::Start(Tag::List(Some(1))) => Event::Html(CowStr::from("\n<ol dir=\"auto\">\n")),
            Event::Start(Tag::List(Some(start))) => Event::Html(CowStr::from(format!(
                "\n<ol dir=\"auto\" start=\"{start}\">\n"
            ))),
            Event::Start(Tag::Table(_)) => Event::Html(CowStr::from("<table dir=\"auto\">")),
            _ => event,
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum AuthoredDirection {
    Explicit,
    Auto,
}

/// Follows the raw HTML elements left open around Markdown blocks and the
/// direction the nearest of them sets. This only decides whether generated
/// blocks receive `dir="auto"`; the sanitizer still checks all authored HTML.
#[derive(Default)]
struct AuthoredDirectionScope {
    open_elements: Vec<(String, Option<AuthoredDirection>)>,
    /// An opening or closing tag that continues on the next line of an HTML block.
    pending: String,
    in_comment: bool,
}

/// Longer unfinished tags are abandoned, so rescanning them stays cheap.
const MAX_PENDING_TAG_LEN: usize = 4096;

impl AuthoredDirectionScope {
    fn is_explicit(&self) -> bool {
        self.open_elements
            .iter()
            .rev()
            .find_map(|(_, direction)| *direction)
            == Some(AuthoredDirection::Explicit)
    }

    fn end_html_block(&mut self) {
        self.pending.clear();
        self.in_comment = false;
    }

    fn scan(&mut self, html: &str) {
        let mut input = std::mem::take(&mut self.pending);
        input.push_str(html);
        let mut rest = input.as_str();

        if self.in_comment {
            let Some(end) = rest.find("-->") else {
                return;
            };
            self.in_comment = false;
            rest = &rest[end + 3..];
        }

        while let Some(start) = rest.find('<') {
            let markup = &rest[start..];
            let Some(end) = markup_end(markup) else {
                if markup.starts_with("<!--") {
                    self.in_comment = true;
                } else if markup.len() <= MAX_PENDING_TAG_LEN {
                    self.pending = markup.to_string();
                }
                return;
            };

            self.apply_markup(&markup[..end]);
            rest = &markup[end..];
        }
    }

    fn apply_markup(&mut self, markup: &str) {
        if let Some(closing) = markup.strip_prefix("</") {
            let name = element_name(closing);
            if let Some(index) = self
                .open_elements
                .iter()
                .rposition(|(open_name, _)| *open_name == name)
            {
                self.open_elements.truncate(index);
            }
            return;
        }

        let Some(opening) = markup.strip_prefix('<') else {
            return;
        };
        let name = element_name(opening);
        let self_closing = markup.trim_end_matches('>').trim_end().ends_with('/');

        if name.is_empty() || self_closing || is_void_element(&name) {
            return;
        }

        let direction = tag_attribute(opening, "dir").and_then(|value| {
            match value.trim().to_ascii_lowercase().as_str() {
                "ltr" | "rtl" => Some(AuthoredDirection::Explicit),
                "auto" => Some(AuthoredDirection::Auto),
                _ => None,
            }
        });
        self.open_elements.push((name, direction));
    }
}

/// Returns the length of the tag or comment starting at `markup`, `Some(1)`
/// when the `<` is ordinary text, or `None` when it continues past the input.
fn markup_end(markup: &str) -> Option<usize> {
    if markup.starts_with("<!--") {
        return markup.find("-->").map(|end| end + 3);
    }

    let starts_markup = markup[1..]
        .chars()
        .next()
        .is_some_and(|next| next.is_ascii_alphabetic() || matches!(next, '/' | '!' | '?'));
    if !starts_markup {
        return Some(1);
    }

    let mut quote = None;
    for (index, character) in markup.char_indices().skip(1) {
        match (quote, character) {
            (Some(open), _) if character == open => quote = None,
            (Some(_), _) => {}
            (None, '"' | '\'') => quote = Some(character),
            (None, '>') => return Some(index + 1),
            _ => {}
        }
    }

    None
}

fn element_name(tag: &str) -> String {
    tag.chars()
        .take_while(|character| character.is_ascii_alphanumeric() || *character == '-')
        .collect::<String>()
        .to_ascii_lowercase()
}

fn is_void_element(name: &str) -> bool {
    matches!(
        name,
        "area"
            | "base"
            | "br"
            | "col"
            | "embed"
            | "hr"
            | "img"
            | "input"
            | "link"
            | "meta"
            | "source"
            | "track"
            | "wbr"
    )
}

/// Reads one attribute value from the inside of an opening tag, after `<`.
fn tag_attribute<'t>(tag: &'t str, wanted: &str) -> Option<&'t str> {
    let bytes = tag.as_bytes();
    let is_space = |byte: u8| byte.is_ascii_whitespace();
    let mut index = bytes
        .iter()
        .position(|&byte| is_space(byte) || byte == b'/' || byte == b'>')?;

    loop {
        while index < bytes.len() && (is_space(bytes[index]) || bytes[index] == b'/') {
            index += 1;
        }
        if index >= bytes.len() || bytes[index] == b'>' {
            return None;
        }

        let name_start = index;
        while index < bytes.len()
            && !matches!(bytes[index], b'=' | b'>' | b'/')
            && !is_space(bytes[index])
        {
            index += 1;
        }
        let name = &tag[name_start..index];

        while index < bytes.len() && is_space(bytes[index]) {
            index += 1;
        }
        let value = if index < bytes.len() && bytes[index] == b'=' {
            index += 1;
            while index < bytes.len() && is_space(bytes[index]) {
                index += 1;
            }
            let (value_start, value_end) = match bytes.get(index) {
                Some(&quote @ (b'"' | b'\'')) => {
                    let start = index + 1;
                    let end = tag[start..]
                        .find(quote as char)
                        .map_or(bytes.len(), |end| start + end);
                    index = (end + 1).min(bytes.len());
                    (start, end)
                }
                _ => {
                    let start = index;
                    while index < bytes.len() && !is_space(bytes[index]) && bytes[index] != b'>' {
                        index += 1;
                    }
                    (start, index)
                }
            };
            &tag[value_start..value_end]
        } else {
            ""
        };

        if name.eq_ignore_ascii_case(wanted) {
            return Some(value);
        }
    }
}

/// Keeps a `dir` attribute only when it names a valid HTML direction,
/// normalized to lowercase.
fn text_direction_attribute(value: &str) -> Option<Cow<'_, str>> {
    let direction = value.trim().to_ascii_lowercase();
    matches!(direction.as_str(), "ltr" | "rtl" | "auto").then(|| Cow::Owned(direction))
}

/// Marks authored link targets. Generated heading ids never contain a colon, so
/// an authored `id` or `name` cannot replace a heading. `findFragmentTarget` in `src/links.ts`
/// looks targets up by the same prefix.
const AUTHORED_ANCHOR_PREFIX: &str = "authored:";

fn authored_anchor(value: &str) -> Option<Cow<'_, str>> {
    let is_valid = !value.is_empty() && !value.contains(char::is_whitespace);
    is_valid.then(|| Cow::Owned(format!("{AUTHORED_ANCHOR_PREFIX}{value}")))
}

/// Keeps a block's `align` attribute only when it names a supported text
/// alignment, normalized to lowercase.
fn text_alignment_attribute(value: &str) -> Option<Cow<'_, str>> {
    let alignment = value.trim().to_ascii_lowercase();
    matches!(alignment.as_str(), "left" | "center" | "right").then(|| Cow::Owned(alignment))
}

fn markdown_options() -> Options {
    let mut options = Options::empty();
    options.insert(Options::ENABLE_TABLES);
    options.insert(Options::ENABLE_STRIKETHROUGH);
    options.insert(Options::ENABLE_MATH);
    options.insert(Options::ENABLE_TASKLISTS);
    options
}

fn collect_heading_ids(markdown: &str) -> Vec<String> {
    let mut slugs = HeadingSlugger::new();
    let mut heading_text = String::new();
    let mut in_heading = false;
    let mut heading_ids = Vec::new();

    for event in Parser::new_ext(markdown, markdown_options()) {
        match event {
            Event::Start(Tag::Heading { .. }) => {
                in_heading = true;
                heading_text.clear();
            }
            Event::End(TagEnd::Heading(_)) if in_heading => {
                heading_ids.push(slugs.unique_slug(&heading_text));
                heading_text.clear();
                in_heading = false;
            }
            Event::Text(text)
            | Event::Code(text)
            | Event::InlineMath(text)
            | Event::DisplayMath(text)
                if in_heading =>
            {
                heading_text.push_str(&text);
            }
            Event::SoftBreak | Event::HardBreak if in_heading => {
                heading_text.push(' ');
            }
            _ => {}
        }
    }

    heading_ids
}

struct HeadingSlugger {
    next_suffix: HashMap<String, usize>,
    used: HashSet<String>,
}

impl HeadingSlugger {
    fn new() -> Self {
        Self {
            next_suffix: HashMap::new(),
            used: HashSet::new(),
        }
    }

    fn unique_slug(&mut self, text: &str) -> String {
        let base = slugify_heading(text);

        if self.used.insert(base.clone()) {
            self.next_suffix.entry(base.clone()).or_insert(1);
            return base;
        }

        let mut suffix = self.next_suffix.get(&base).copied().unwrap_or(1);
        loop {
            let candidate = format!("{base}-{suffix}");
            suffix += 1;

            if self.used.insert(candidate.clone()) {
                self.next_suffix.insert(base, suffix);
                return candidate;
            }
        }
    }
}

fn slugify_heading(text: &str) -> String {
    let mut slug = String::new();
    let mut previous_was_separator = false;

    for character in text.trim().chars().flat_map(char::to_lowercase) {
        if character.is_alphanumeric() {
            slug.push(character);
            previous_was_separator = false;
        } else if !slug.is_empty() && !previous_was_separator {
            slug.push('-');
            previous_was_separator = true;
        }
    }

    while slug.ends_with('-') {
        slug.pop();
    }

    if slug.is_empty() {
        "heading".to_string()
    } else {
        slug
    }
}

struct HeadingIdRewriter {
    ids: VecDeque<String>,
}

impl HeadingIdRewriter {
    fn new(ids: Vec<String>) -> Self {
        Self { ids: ids.into() }
    }

    fn rewrite_event<'a>(
        &mut self,
        event: Event<'a>,
        placeholders: &mut Placeholders,
    ) -> Event<'a> {
        match event {
            Event::Start(Tag::Heading {
                level,
                id: _,
                classes,
                attrs,
            }) => {
                let id = self
                    .ids
                    .pop_front()
                    .map(|public_id| CowStr::from(placeholders.insert(Slot::HeadingId, public_id)));

                Event::Start(Tag::Heading {
                    level,
                    id,
                    classes,
                    attrs,
                })
            }
            _ => event,
        }
    }
}

struct TableAlignmentRewriter {
    alignments: Vec<Alignment>,
    table_part: TablePart,
    cell_index: usize,
}

impl TableAlignmentRewriter {
    fn new() -> Self {
        Self {
            alignments: Vec::new(),
            table_part: TablePart::Body,
            cell_index: 0,
        }
    }

    fn rewrite_event<'a>(
        &mut self,
        event: Event<'a>,
        placeholders: &mut Placeholders,
    ) -> Event<'a> {
        match event {
            Event::Start(Tag::Table(alignments)) => {
                self.alignments = alignments;
                self.table_part = TablePart::Head;
                self.cell_index = 0;
                Event::Start(Tag::Table(Vec::new()))
            }
            Event::Start(Tag::TableHead) => {
                self.table_part = TablePart::Head;
                self.cell_index = 0;
                Event::Start(Tag::TableHead)
            }
            Event::End(TagEnd::TableHead) => {
                self.table_part = TablePart::Body;
                self.cell_index = 0;
                Event::End(TagEnd::TableHead)
            }
            Event::Start(Tag::TableRow) => {
                self.cell_index = 0;
                Event::Start(Tag::TableRow)
            }
            Event::Start(Tag::TableCell) => {
                Event::Html(CowStr::from(self.table_cell_start_tag(placeholders)))
            }
            Event::End(TagEnd::TableCell) => {
                let tag = self.table_part.cell_tag();
                self.cell_index += 1;
                Event::Html(CowStr::from(format!("</{tag}>")))
            }
            Event::End(TagEnd::Table) => {
                self.alignments.clear();
                self.table_part = TablePart::Body;
                self.cell_index = 0;
                Event::End(TagEnd::Table)
            }
            _ => event,
        }
    }

    fn table_cell_start_tag(&self, placeholders: &mut Placeholders) -> String {
        let tag = self.table_part.cell_tag();

        match self
            .alignments
            .get(self.cell_index)
            .and_then(markdown_alignment_class)
        {
            Some(public_class) => {
                let placeholder = placeholders.insert(Slot::TableCellClass, public_class);
                format!("<{tag} class=\"{placeholder}\">")
            }
            None => format!("<{tag}>"),
        }
    }
}

#[derive(Clone, Copy)]
enum TablePart {
    Head,
    Body,
}

impl TablePart {
    fn cell_tag(self) -> &'static str {
        match self {
            Self::Head => "th",
            Self::Body => "td",
        }
    }
}

fn markdown_alignment_class(alignment: &Alignment) -> Option<&'static str> {
    match alignment {
        Alignment::Left => Some("hushmark-align-left"),
        Alignment::Center => Some("hushmark-align-center"),
        Alignment::Right => Some("hushmark-align-right"),
        Alignment::None => None,
    }
}

fn rewrite_mermaid_code_block<'a>(event: Event<'a>, placeholders: &mut Placeholders) -> Event<'a> {
    match event {
        Event::Start(Tag::CodeBlock(CodeBlockKind::Fenced(info))) if is_mermaid_fence(&info) => {
            let placeholder = placeholders.insert(Slot::CodeLanguage, "mermaid-source");
            Event::Start(Tag::CodeBlock(CodeBlockKind::Fenced(CowStr::from(
                placeholder,
            ))))
        }
        _ => event,
    }
}

fn is_mermaid_fence(info: &str) -> bool {
    info.split_ascii_whitespace()
        .next()
        .is_some_and(|language| language.eq_ignore_ascii_case("mermaid"))
}

fn rewrite_math<'a>(event: Event<'a>, placeholders: &mut Placeholders) -> Vec<Event<'a>> {
    let (source, public_classes) = match event {
        Event::InlineMath(source) => (source, "math math-inline"),
        Event::DisplayMath(source) => (source, "math math-display"),
        _ => return vec![event],
    };
    let placeholder = placeholders.insert(Slot::MathClass, public_classes);

    vec![
        Event::Html(CowStr::from(format!("<span class=\"{placeholder}\">"))),
        Event::Text(source),
        Event::Html(CowStr::from("</span>")),
    ]
}

fn rewrite_task_list_marker<'a>(event: Event<'a>, placeholders: &mut Placeholders) -> Event<'a> {
    match event {
        Event::TaskListMarker(checked) => {
            let marker = if checked {
                r#"<input class="task-list-marker" type="checkbox" checked disabled aria-label="Completed task">"#
            } else {
                r#"<input class="task-list-marker" type="checkbox" disabled aria-label="Incomplete task">"#
            };
            let placeholder = placeholders.insert(Slot::TaskListMarker, marker);
            Event::Html(CowStr::from(format!(
                "<span class=\"{placeholder}\"></span>"
            )))
        }
        _ => event,
    }
}

/// Embeds safe local images as `data:` URLs, clears rejected local paths, and
/// leaves remote images unchanged.
fn image_source<'u>(base_dir: Option<&Path>, src: &'u str) -> Cow<'u, str> {
    match local_image_data_uri(base_dir, src) {
        ImageResolution::Resolved(data_uri) => Cow::Owned(data_uri),
        ImageResolution::RejectedLocal => Cow::Borrowed(""),
        ImageResolution::NotLocal => Cow::Borrowed(src),
    }
}

enum ImageResolution {
    Resolved(String),
    RejectedLocal,
    NotLocal,
}

fn local_image_data_uri(base_dir: Option<&Path>, src: &str) -> ImageResolution {
    if has_file_scheme(src) || looks_like_windows_absolute_path(src) {
        return ImageResolution::RejectedLocal;
    }

    if has_url_scheme(src) {
        return ImageResolution::NotLocal;
    }

    let Some(base_dir) = base_dir else {
        return ImageResolution::NotLocal;
    };

    // Sites such as GitHub accept `image.png?raw=true`. A file whose name really
    // contains `?` or `#` still wins when it exists.
    let without_suffix = src.split(['?', '#']).next().unwrap_or(src);
    read_local_image(base_dir, src)
        .or_else(|| read_local_image(base_dir, without_suffix))
        .map_or(ImageResolution::RejectedLocal, ImageResolution::Resolved)
}

/// Returns a supported image inside `base_dir` as a `data:` URL.
fn read_local_image(base_dir: &Path, src: &str) -> Option<String> {
    let decoded_src = percent_decode_str(src).decode_utf8().ok()?;
    let relative_path = Path::new(decoded_src.as_ref());
    if !is_safe_relative_image_path(relative_path) {
        return None;
    }

    let mime_type = image_mime_type(relative_path)?;
    let path = fs::canonicalize(base_dir.join(relative_path)).ok()?;
    if !path.starts_with(base_dir) || !path.is_file() {
        return None;
    }

    let bytes = fs::read(path).ok()?;
    Some(format!(
        "data:{mime_type};base64,{}",
        BASE64_STANDARD.encode(bytes)
    ))
}

fn has_file_scheme(src: &str) -> bool {
    src.get(..5)
        .is_some_and(|scheme| scheme.eq_ignore_ascii_case("file:"))
}

fn looks_like_windows_absolute_path(src: &str) -> bool {
    let mut chars = src.chars();
    matches!(chars.next(), Some(character) if character.is_ascii_alphabetic())
        && matches!(chars.next(), Some(':'))
        && matches!(chars.next(), Some('\\' | '/'))
}

fn canonical_document_dir(document_path: &Path) -> Option<PathBuf> {
    fs::canonicalize(document_path)
        .ok()
        .and_then(|path| path.parent().map(Path::to_path_buf))
}

fn navigation_root_for_document_path(document_path: &Path) -> Option<PathBuf> {
    canonical_document_dir(document_path)
}

struct ResolvedLinkedMarkdownPath {
    path: PathBuf,
    navigation_root: PathBuf,
    fragment: Option<String>,
}

fn resolve_linked_markdown_path(
    current_path: &Path,
    navigation_root: &Path,
    href: &str,
) -> Result<ResolvedLinkedMarkdownPath, String> {
    let parsed = parse_relative_markdown_link(href)?;
    let navigation_root = fs::canonicalize(navigation_root).map_err(|error| {
        format!(
            "Hushmark could not access the document folder {}. {error}",
            navigation_root.display()
        )
    })?;

    if !navigation_root.is_dir() {
        return Err(format!(
            "Hushmark could not use {} as the document folder.",
            navigation_root.display()
        ));
    }

    let current_path = fs::canonicalize(current_path).map_err(|error| {
        format!(
            "Hushmark could not locate the current Markdown document {}. {error}",
            current_path.display()
        )
    })?;

    if !current_path.is_file() || !current_path.starts_with(&navigation_root) {
        return Err("Hushmark could not open that link from this document.".to_string());
    }

    let Some(current_dir) = current_path.parent() else {
        return Err("Hushmark could not determine the current document folder.".to_string());
    };

    let target_path = current_dir.join(&parsed.path);
    let target_path = fs::canonicalize(&target_path).map_err(|error| {
        format!(
            "Hushmark could not find the linked Markdown file at {}. {error}",
            target_path.display()
        )
    })?;

    if !target_path.starts_with(&navigation_root) {
        return Err(
            "Hushmark blocked a linked Markdown file outside this document folder.".to_string(),
        );
    }

    if !target_path.is_file() || !is_markdown_path(&target_path) {
        return Err(format!(
            "Only .md and .markdown links can be opened in Hushmark. {} was not opened.",
            target_path.display()
        ));
    }

    Ok(ResolvedLinkedMarkdownPath {
        path: target_path,
        navigation_root,
        fragment: parsed.fragment,
    })
}

struct ParsedRelativeMarkdownLink {
    path: PathBuf,
    fragment: Option<String>,
}

fn parse_relative_markdown_link(href: &str) -> Result<ParsedRelativeMarkdownLink, String> {
    let href = href.trim();
    if href.is_empty() || href.chars().any(char::is_control) {
        return Err("Hushmark could not open that Markdown link.".to_string());
    }

    if has_url_scheme(href) {
        return Err("Hushmark does not open that link as a local Markdown document.".to_string());
    }

    let (path_part, fragment) = href.split_once('#').unwrap_or((href, ""));
    if path_part.is_empty() {
        return Err("Hushmark could not open an empty Markdown link.".to_string());
    }

    let decoded_path = percent_decode_str(path_part)
        .decode_utf8()
        .map_err(|_| "Hushmark could not decode that Markdown link.".to_string())?;

    if decoded_path
        .chars()
        .any(|character| character.is_control() || character == '\0')
    {
        return Err("Hushmark could not open that Markdown link.".to_string());
    }

    let path = Path::new(decoded_path.as_ref());
    if !is_safe_relative_document_link_path(path) {
        return Err("Hushmark only opens relative links to local Markdown files.".to_string());
    }

    if !is_markdown_path(path) {
        return Err("Hushmark only opens .md and .markdown document links.".to_string());
    }

    Ok(ParsedRelativeMarkdownLink {
        path: path.to_path_buf(),
        fragment: (!fragment.is_empty()).then(|| fragment.to_string()),
    })
}

fn is_safe_relative_document_link_path(path: &Path) -> bool {
    let mut has_normal_component = false;

    for component in path.components() {
        match component {
            Component::Normal(_) => has_normal_component = true,
            Component::CurDir | Component::ParentDir => {}
            Component::RootDir | Component::Prefix(_) => return false,
        }
    }

    has_normal_component
}

fn path_to_string(path: &Path) -> String {
    path.display().to_string()
}

fn has_url_scheme(src: &str) -> bool {
    let Some(separator) = src.find(':') else {
        return false;
    };

    let scheme = &src[..separator];
    !scheme.is_empty()
        && scheme.starts_with(|character: char| character.is_ascii_alphabetic())
        && scheme.chars().all(|character| {
            character.is_ascii_alphanumeric() || matches!(character, '+' | '-' | '.')
        })
}

fn is_safe_relative_image_path(path: &Path) -> bool {
    let mut has_normal_component = false;

    for component in path.components() {
        match component {
            Component::Normal(_) => has_normal_component = true,
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => return false,
        }
    }

    has_normal_component
}

fn image_mime_type(path: &Path) -> Option<&'static str> {
    let extension = path.extension()?.to_str()?;

    if extension.eq_ignore_ascii_case("png") {
        Some("image/png")
    } else if extension.eq_ignore_ascii_case("jpg") || extension.eq_ignore_ascii_case("jpeg") {
        Some("image/jpeg")
    } else if extension.eq_ignore_ascii_case("gif") {
        Some("image/gif")
    } else if extension.eq_ignore_ascii_case("svg") {
        Some("image/svg+xml")
    } else if extension.eq_ignore_ascii_case("webp") {
        Some("image/webp")
    } else {
        None
    }
}

fn file_name(path: &Path) -> String {
    path.file_name()
        .and_then(|name| name.to_str())
        .map(str::to_owned)
        .unwrap_or_else(|| path.display().to_string())
}

fn read_error_message(path: &Path, error: std::io::Error) -> String {
    let path = path.display();

    match error.kind() {
        ErrorKind::NotFound => {
            format!("Hushmark could not find {path}. The file may have moved or been deleted.")
        }
        ErrorKind::PermissionDenied => {
            format!("Hushmark does not have permission to read {path}.")
        }
        ErrorKind::InvalidData => {
            format!("Hushmark could not read {path} as UTF-8 Markdown.")
        }
        _ => format!("Hushmark could not read {path}. {error}"),
    }
}

fn is_markdown_path(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .map(|extension| {
            extension.eq_ignore_ascii_case("md") || extension.eq_ignore_ascii_case("markdown")
        })
        .unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use std::{env, fs, path::Path};

    use pulldown_cmark::Options;

    use super::{
        document_version, is_markdown_path, load_dropped_markdown_file,
        load_initial_document_from_arg, load_linked_markdown_file, load_markdown_file,
        markdown_options, markup_end, reload_markdown_file, render_document_to_safe_html,
        render_markdown_to_safe_html, tag_attribute,
    };

    #[test]
    fn markdown_options_define_current_support_baseline() {
        let options = markdown_options();

        assert!(options.contains(Options::ENABLE_TABLES));
        assert!(options.contains(Options::ENABLE_STRIKETHROUGH));
        assert!(options.contains(Options::ENABLE_MATH));
        assert!(options.contains(Options::ENABLE_TASKLISTS));
        assert!(!options.contains(Options::ENABLE_FOOTNOTES));
        assert!(!options.contains(Options::ENABLE_HEADING_ATTRIBUTES));
        assert!(!options.contains(Options::ENABLE_GFM));
    }

    #[test]
    fn enabled_markdown_extensions_render_as_html() {
        let html = render_markdown_to_safe_html(
            "| Feature | State |\n| --- | --- |\n| Tables | Enabled |\n\n~~removed~~",
        );

        assert!(html.contains("<table dir=\"auto\">"));
        assert!(html.contains("<th>Feature</th>"));
        assert!(html.contains("<td>Enabled</td>"));
        assert!(html.contains("<del>removed</del>"));
    }

    #[test]
    fn generated_text_blocks_resolve_their_own_direction() {
        let html = render_markdown_to_safe_html(
            "# שלום\n\nפסקה\n\n> ציטוט\n\n- one\n- two\n\n1. first\n\npause\n\n3. third\n\n| א | ב |\n| --- | --- |\n| 1 | 2 |",
        );

        assert!(html.contains("<h1 id=\"שלום\" dir=\"auto\">שלום</h1>"));
        assert!(html.contains("<p dir=\"auto\">פסקה</p>"));
        assert!(html.contains("<blockquote dir=\"auto\">\n<p>ציטוט</p>"));
        assert!(html.contains("<ul dir=\"auto\">\n<li>one</li>"));
        assert!(html.contains("<ol dir=\"auto\">\n<li>first</li>"));
        assert!(html.contains("<ol dir=\"auto\" start=\"3\">"));
        assert!(html.contains("<table dir=\"auto\"><thead><tr><th>א</th>"));
        assert_eq!(html.matches("<p dir=\"auto\">").count(), 2);
    }

    #[test]
    fn nested_blocks_inherit_their_container_direction() {
        let html = render_markdown_to_safe_html(
            "> # ציטוט\n>\n> פסקה\n>\n> - פריט\n\n- loose\n\n  > quoted\n\n  | a |\n  | --- |\n  | b |\n\n  - nested",
        );

        assert!(html.contains("<blockquote dir=\"auto\">\n<h1 id=\"ציטוט\">ציטוט</h1>"));
        assert!(html.contains("<p>פסקה</p>"));
        assert!(html.contains("<ul>\n<li>פריט</li>"));
        assert!(html.contains("<ul dir=\"auto\">\n<li>\n<p>loose</p>"));
        assert!(html.contains("<blockquote>\n<p>quoted</p>"));
        assert!(html.contains("<table><thead>"));
        assert!(html.contains("<ul>\n<li>nested</li>"));
        assert_eq!(html.matches("dir=").count(), 2);
    }

    #[test]
    fn code_blocks_and_list_items_do_not_receive_their_own_direction() {
        let html =
            render_markdown_to_safe_html("```rust\nlet x = 1;\n```\n\n    indented\n\n- item");

        assert!(html.contains("<pre><code class=\"\">let x = 1;"));
        assert!(html.contains("<pre><code>indented"));
        assert!(html.contains("<li>item</li>"));
    }

    #[test]
    fn authored_direction_wrappers_win_over_detection() {
        let html = render_markdown_to_safe_html(
            "<div dir=\"rtl\">\n\n# כותרת\n\n* **Greedy** הוא\n\n| n | ערך |\n| --- | --- |\n| 2 | 3 |\n\n</div>\n\nafter\n\n| strategy |\n| --- |\n| greedy |",
        );

        assert!(html.contains("<div dir=\"rtl\">"));
        assert!(html.contains("<h1 id=\"כותרת\">כותרת</h1>"));
        assert!(html.contains("<ul>\n<li><strong>Greedy</strong> הוא</li>"));
        assert!(html.contains("<table><thead><tr><th>n</th>"));
        assert!(html.contains("<p dir=\"auto\">after</p>"));
        assert!(html.contains("<table dir=\"auto\"><thead><tr><th>strategy</th>"));
    }

    #[test]
    fn nearest_authored_direction_decides_detection() {
        let html = render_markdown_to_safe_html(
            "<section dir=\"RTL\"><div dir=\"auto\">\n\nauto inside\n\n</div>\n\nrtl again\n\n</section>\n\n<div lang=\"he\">\n\nno direction\n\n</div>",
        );

        assert!(html.contains("<p dir=\"auto\">auto inside</p>"));
        assert!(html.contains("<p>rtl again</p>"));
        assert!(html.contains("<p dir=\"auto\">no direction</p>"));
    }

    #[test]
    fn authored_direction_scope_reads_tags_across_lines_and_ignores_comments() {
        let html = render_markdown_to_safe_html(
            "<!-- <div dir=\"rtl\"> -->\n<!--\n<div dir=\"rtl\">\n-->\n\nfirst\n\n<div\n  class=\"x\"\n  dir='ltr'>\n\nsecond\n\n</div>\n\nthird\n\n<div dir=\"rtl\"/><br dir=\"rtl\">\n\nfourth",
        );

        assert!(html.contains("<p dir=\"auto\">first</p>"));
        assert!(html.contains("<p>second</p>"));
        assert!(html.contains("<p dir=\"auto\">third</p>"));
        assert!(html.contains("<p dir=\"auto\">fourth</p>"));
    }

    #[test]
    fn tag_attribute_reads_quoted_unquoted_and_bare_attributes() {
        assert_eq!(tag_attribute("div hidden dir=rtl>", "dir"), Some("rtl"));
        assert_eq!(
            tag_attribute("div title='a > b' DIR = \"ltr\">", "dir"),
            Some("ltr")
        );
        assert_eq!(tag_attribute("div data-dir=\"rtl\">", "dir"), None);
        assert_eq!(tag_attribute("div>", "dir"), None);
        assert_eq!(markup_end("<div title='a > b'>x"), Some(19));
        assert_eq!(markup_end("< 3"), Some(1));
        assert_eq!(markup_end("<div"), None);
    }

    #[test]
    fn author_direction_attributes_are_kept_only_when_valid() {
        let html = render_markdown_to_safe_html(
            r#"<div dir="RTL">rtl</div>
<p dir=" ltr ">ltr</p>
<span dir="auto">auto</span>
<bdo dir="rtl">bdo</bdo>
<bdi>bdi</bdi>
<div dir="sideways" title="kept">bad</div>"#,
        );

        assert!(html.contains("<div dir=\"rtl\">rtl</div>"));
        assert!(html.contains("<p dir=\"ltr\">ltr</p>"));
        assert!(html.contains("<span dir=\"auto\">auto</span>"));
        assert!(html.contains("<bdo dir=\"rtl\">bdo</bdo>"));
        assert!(html.contains("<bdi>bdi</bdi>"));
        assert!(html.contains("<div title=\"kept\">bad</div>"));
        assert!(!html.contains("sideways"));
    }

    #[test]
    fn author_block_alignment_is_kept_only_when_valid() {
        let html = render_markdown_to_safe_html(
            r#"<h1 align="center">Title</h1>
<h6 align="right">Small</h6>
<p align=" CENTER ">centered</p>
<div align="left">left</div>
<p align="justify" title="kept">bad</p>
<span align="center">inline</span>"#,
        );

        assert!(html.contains("<h1 align=\"center\">Title</h1>"), "{html}");
        assert!(html.contains("<h6 align=\"right\">Small</h6>"), "{html}");
        assert!(html.contains("<p align=\"center\">centered</p>"), "{html}");
        assert!(html.contains("<div align=\"left\">left</div>"), "{html}");
        assert!(html.contains("<p title=\"kept\">bad</p>"), "{html}");
        assert!(html.contains("<span>inline</span>"), "{html}");
    }

    #[test]
    fn inline_and_display_math_render_as_escaped_controlled_spans() {
        let html = render_markdown_to_safe_html("Inline $a < b$.\n\n$$\nE = mc^2 < script\n$$");

        assert!(html.contains("<span class=\"math math-inline\">a &lt; b</span>"));
        assert!(html.contains("<span class=\"math math-display\">"));
        assert!(html.contains("E = mc^2 &lt; script"));
        assert!(!html.contains("hushmark-token"));
    }

    #[test]
    fn mermaid_fences_render_as_escaped_controlled_code_blocks() {
        let html = render_markdown_to_safe_html(
            "```mermaid\nflowchart LR\n    Start --> \"<Finish>\"\n```",
        );

        assert!(html.contains("<pre><code class=\"mermaid-source\">"));
        assert!(html.contains("Start --&gt; \"&lt;Finish&gt;\""));
        assert!(!html.contains("hushmark-token"));
    }

    #[test]
    fn mermaid_fence_language_is_case_insensitive_and_allows_info_suffixes() {
        let html = render_markdown_to_safe_html(
            "```Mermaid diagram-title\nsequenceDiagram\n    A->>B: Hello\n```",
        );

        assert!(html.contains("<pre><code class=\"mermaid-source\">"));
    }

    #[test]
    fn ordinary_fences_and_raw_html_cannot_opt_into_mermaid_rendering() {
        let html = render_markdown_to_safe_html(
            "```text\nflowchart LR\n    A --> B\n```\n\n<code class=\"mermaid-source\">graph TD; X-->Y</code>",
        );

        assert!(html.contains("<pre><code"), "{html}");
        assert!(!html.contains("class=\"mermaid-source\""));
        assert!(html.contains("graph TD; X--&gt;Y"));
    }

    #[test]
    fn task_lists_render_as_controlled_disabled_checkboxes() {
        let html = render_markdown_to_safe_html(
            "- [ ] Review the draft\n- [x] Publish it\n  - [X] Keep nested tasks readable",
        );

        assert_eq!(html.matches("class=\"task-list-marker\"").count(), 3);
        assert_eq!(html.matches("checked disabled").count(), 2);
        assert!(html.contains("aria-label=\"Incomplete task\""));
        assert!(html.contains("aria-label=\"Completed task\""));
        assert!(!html.contains("hushmark-token"));
    }

    #[test]
    fn raw_html_cannot_inject_task_list_controls() {
        let html = render_markdown_to_safe_html(
            r#"<input class="task-list-marker" type="checkbox" checked>
<span class="task-list-marker" role="checkbox">Forged</span>"#,
        );

        assert!(!html.contains("<input"));
        assert!(!html.contains("class=\"task-list-marker\""));
        assert!(!html.contains("role=\"checkbox\""));
        assert!(html.contains("Forged"));
    }

    #[test]
    fn raw_html_cannot_opt_into_math_rendering() {
        let html = render_markdown_to_safe_html(
            r#"<span class="math math-display">\href{javascript:alert(1)}{unsafe}</span>"#,
        );

        assert!(html.contains("<span"));
        assert!(!html.contains("class=\"math"));
        assert!(!html.contains("href=\"javascript:"));
    }

    #[test]
    fn currency_and_unclosed_math_delimiters_remain_plain_text() {
        let html = render_markdown_to_safe_html(
            "The notebook costs $5.00 and the pen costs $2.00.\n\nUnclosed $x + y",
        );

        assert!(html.contains("$5.00"));
        assert!(html.contains("$2.00"));
        assert!(html.contains("Unclosed $x + y"));
        assert!(!html.contains("class=\"math"));
    }

    #[test]
    fn valid_yaml_front_matter_renders_as_escaped_metadata() {
        let html = render_document_to_safe_html(
            "---\ntitle: \"AI <Guide>\"\ndraft: false\ncount: 3\n---\n# Introduction",
        );

        assert!(html.contains("<dl class=\"hushmark-front-matter\" dir=\"auto\">"));
        assert!(html.contains("<dt>title</dt><dd dir=\"auto\">AI &lt;Guide&gt;</dd>"));
        assert!(html.contains("<dt>draft</dt><dd dir=\"auto\">false</dd>"));
        assert!(html.contains("<dt>count</dt><dd dir=\"auto\">3</dd>"));
        assert!(html.contains("<h1 id=\"introduction\" dir=\"auto\">Introduction</h1>"));
        assert!(!html.contains("<hr>"));
        assert!(!html.contains("title:"));
        assert!(!html.contains("hushmark-token"));
    }

    #[test]
    fn markdown_table_alignment_renders_as_controlled_classes() {
        let html = render_markdown_to_safe_html(
            "| Left | Center | Right |\n| :--- | :---: | ---: |\n| apple | banana | 123 |",
        );

        assert!(html.contains("<th class=\"hushmark-align-left\">Left</th>"));
        assert!(html.contains("<th class=\"hushmark-align-center\">Center</th>"));
        assert!(html.contains("<th class=\"hushmark-align-right\">Right</th>"));
        assert!(html.contains("<td class=\"hushmark-align-left\">apple</td>"));
        assert!(html.contains("<td class=\"hushmark-align-center\">banana</td>"));
        assert!(html.contains("<td class=\"hushmark-align-right\">123</td>"));
        assert!(!html.contains("style="));
        assert!(!html.contains("hushmark-token"));
    }

    #[test]
    fn generates_heading_ids_from_markdown_heading_text() {
        let html = render_markdown_to_safe_html(
            "# Introduction\n\n## My Section\n\n### Install / Update\n\n#### Four\n\n##### Five\n\n###### Six",
        );

        assert!(html.contains("<h1 id=\"introduction\" dir=\"auto\">Introduction</h1>"));
        assert!(html.contains("<h2 id=\"my-section\" dir=\"auto\">My Section</h2>"));
        assert!(html.contains("<h3 id=\"install-update\" dir=\"auto\">Install / Update</h3>"));
        assert!(html.contains("<h4 id=\"four\" dir=\"auto\">Four</h4>"));
        assert!(html.contains("<h5 id=\"five\" dir=\"auto\">Five</h5>"));
        assert!(html.contains("<h6 id=\"six\" dir=\"auto\">Six</h6>"));
        assert!(!html.contains("hushmark-token"));
    }

    #[test]
    fn duplicate_heading_ids_get_stable_suffixes() {
        let html = render_markdown_to_safe_html("# Intro\n\n## Intro\n\n### Intro");

        assert!(html.contains("<h1 id=\"intro\" dir=\"auto\">Intro</h1>"));
        assert!(html.contains("<h2 id=\"intro-1\" dir=\"auto\">Intro</h2>"));
        assert!(html.contains("<h3 id=\"intro-2\" dir=\"auto\">Intro</h3>"));
    }

    #[test]
    fn punctuation_and_empty_heading_slugs_are_predictable() {
        let html = render_markdown_to_safe_html("# !!!\n\n## Install / Update\n\n### ...");

        assert!(html.contains("<h1 id=\"heading\" dir=\"auto\">!!!</h1>"));
        assert!(html.contains("<h2 id=\"install-update\" dir=\"auto\">Install / Update</h2>"));
        assert!(html.contains("<h3 id=\"heading-1\" dir=\"auto\">...</h3>"));
    }

    #[test]
    fn unicode_heading_ids_are_preserved() {
        let html = render_markdown_to_safe_html("# שלום עולם");

        assert!(html.contains("<h1 id=\"שלום-עולם\" dir=\"auto\">שלום עולם</h1>"));
    }

    #[test]
    fn fragment_links_are_preserved_for_generated_heading_ids() {
        let html = render_markdown_to_safe_html("[Jump](#my-section)\n\n## My Section");

        assert!(html.contains("<a href=\"#my-section\""));
        assert!(html.contains("<h2 id=\"my-section\" dir=\"auto\">My Section</h2>"));
    }

    #[test]
    fn many_heading_ids_are_not_corrupted_by_placeholder_prefixes() {
        let html = render_markdown_to_safe_html(
            "# Root

## Alpha

## Beta

## Gamma

## Delta

## Epsilon

## Zeta

## Eta

## Theta

## Iota

## Duplicate heading

## Duplicate heading

## Install / Update",
        );

        assert!(html.contains("<h2 id=\"duplicate-heading\" dir=\"auto\">Duplicate heading</h2>"));
        assert!(html.contains("<h2 id=\"duplicate-heading-1\" dir=\"auto\">Duplicate heading</h2>"));
        assert!(html.contains("<h2 id=\"install-update\" dir=\"auto\">Install / Update</h2>"));
        assert!(!html.contains("alpha0"));
        assert!(!html.contains("alpha1"));
        assert!(!html.contains("hushmark-token"));
    }

    #[test]
    fn raw_html_headings_cannot_take_generated_ids_or_unsafe_attributes() {
        let html = render_markdown_to_safe_html(
            r#"<h2 id="my-section" class="evil" onclick="alert(1)">Raw</h2>

## My Section"#,
        );

        assert_eq!(html.matches("id=\"my-section\"").count(), 1);
        assert!(html.contains("<h2 id=\"authored:my-section\">Raw</h2>"));
        assert!(html.contains("<h2 id=\"my-section\" dir=\"auto\">My Section</h2>"));
        assert!(!html.contains("onclick"));
        assert!(!html.contains("class=\"evil\""));
    }

    #[test]
    fn many_table_alignment_classes_are_not_corrupted_by_placeholder_prefixes() {
        let html = render_markdown_to_safe_html(
            "| Left | Center | Right |\n| :--- | :---: | ---: |\n| one | two | 3 |\n| four | five | 6 |\n| seven | eight | 9 |",
        );

        assert_eq!(html.matches("class=\"hushmark-align-left\"").count(), 4);
        assert_eq!(html.matches("class=\"hushmark-align-center\"").count(), 4);
        assert_eq!(html.matches("class=\"hushmark-align-right\"").count(), 4);
        assert!(!html.contains("hushmark-align-center0"));
        assert!(!html.contains("hushmark-align-right1"));
        assert!(!html.contains("hushmark-token"));
    }

    #[test]
    fn markdown_features_fixture_links_and_table_alignment_render_correctly() {
        let html =
            render_markdown_to_safe_html(include_str!("../../examples/markdown-features.md"));

        for fragment in [
            "h2-text-formatting",
            "tables",
            "heading-with-spaces",
            "duplicate-heading",
            "duplicate-heading-1",
            "install-update",
            "heading",
        ] {
            assert!(
                html.contains(&format!("href=\"#{fragment}\"")),
                "missing fixture href #{fragment}"
            );
            assert!(
                html.contains(&format!("id=\"{fragment}\"")),
                "missing fixture id {fragment}"
            );
        }

        assert!(html.contains("href=\"#%D7%A9%D7%9C%D7%95%D7%9D-%D7%A2%D7%95%D7%9C%D7%9D\""));
        assert!(html.contains("id=\"שלום-עולם\""));
        assert!(html.contains("href=\"#missing-fragment\""));
        assert!(!html.contains("id=\"missing-fragment\""));
        assert!(html.contains("<td class=\"hushmark-align-center\">middle</td>"));
        assert!(html.contains("<td class=\"hushmark-align-right\">789</td>"));
        assert!(!html.contains("hushmark-align-center0"));
        assert!(!html.contains("hushmark-token"));
    }

    #[test]
    fn raw_html_table_styles_and_classes_are_still_stripped() {
        let html = render_markdown_to_safe_html(
            r#"<table>
<tr>
<td style="text-align: right" class="hushmark-align-right evil" onclick="alert(1)">Raw</td>
</tr>
</table>"#,
        );

        assert!(html.contains("<td"));
        assert!(html.contains("Raw"));
        assert!(!html.contains("style="));
        assert!(!html.contains("onclick"));
        assert!(!html.contains("hushmark-align-right"));
        assert!(!html.contains("evil"));
    }

    #[test]
    fn unsupported_markdown_extensions_remain_plain_content() {
        let html = render_markdown_to_safe_html(
            "Footnote reference[^1]\n\n[^1]: Footnote body\n\n# Heading {#custom .accent}",
        );

        assert!(html.contains("Footnote reference[^1]"));
        assert!(!html.contains("footnote-reference"));
        assert!(html.contains("Heading {#custom .accent}"));
        assert!(!html.contains("id=\"custom\""));
        assert!(!html.contains("class=\"accent\""));
    }

    #[test]
    fn sanitizes_unsafe_raw_html() {
        let html =
            render_markdown_to_safe_html("# Hello\n\n<script>alert('xss')</script>\n\n**world**");

        assert!(html.contains("<h1 id=\"hello\" dir=\"auto\">Hello</h1>"));
        assert!(html.contains("<strong>world</strong>"));
        assert!(!html.contains("<script>"));
        assert!(!html.contains("alert('xss')"));
    }

    #[test]
    fn sanitizes_unsafe_attributes_and_links() {
        let html = render_markdown_to_safe_html(
            r#"<img src="example.png" alt="Example" onerror="alert(1)">
<a href="https://example.com" onclick="alert(1)">safe link</a>

[bad link](javascript:alert(1))
![bad image](javascript:alert(1))"#,
        );

        assert!(html.contains("src=\"example.png\""));
        assert!(html.contains("href=\"https://example.com\""));
        assert!(html.contains("safe link"));
        assert!(html.contains("bad link"));
        assert!(!html.contains("onerror"));
        assert!(!html.contains("onclick"));
        assert!(!html.contains("javascript:"));
    }

    /// Known HTML injection and mutation-XSS vectors, including the shapes of
    /// published ammonia advisories, so a dependency or configuration change
    /// that reopens one fails here regardless of the sanitizer version.
    const INJECTION_VECTORS: &[&str] = &[
        "<svg><animate onbegin=alert(1) attributeName=x dur=1s>",
        "<svg><a><animate attributeName=href values=javascript:alert(1) /><text x=20 y=20>Click</text></a></svg>",
        "<svg><set attributeName=onmouseover to=alert(1) /></svg>",
        "<svg><a xlink:href=\"javascript:alert(1)\"><text>x</text></a></svg>",
        "<math><annotation-xml encoding=\"text/html\"><img src=x onerror=alert(1)></annotation-xml></math>",
        "<math><mtext><table><mglyph><style><img src=x onerror=alert(1)>",
        "<math><mi xlink:href=\"javascript:alert(1)\">x</mi></math>",
        "<math xmlns=\"http://www.w3.org/1998/Math/MathML\"><set href=\"javascript:alert(1)\"><mi>x</mi></set></math>",
        "<p style=\"background:url(javascript:alert(1))\">x</p>",
        "<p style=\"background:URL('https://tracker.example/x')\">x</p>",
        "<style>@import 'https://tracker.example/x.css';</style>",
        "<iframe srcdoc=\"<script>alert(1)</script>\"></iframe>",
        "<object data=\"data:text/html,<script>alert(1)</script>\"></object>",
        "<embed src=\"javascript:alert(1)\">",
        "<form action=\"https://example.com\"><button formaction=\"javascript:alert(1)\">x</button></form>",
        "<a href=\"jav&#x61;script:alert(1)\">x</a>",
        "<a href=\"  JaVaScRiPt:alert(1)\">x</a>",
        "<a href=\"java\tscript:alert(1)\">x</a>",
        "<a href=\"vbscript:msgbox(1)\">x</a>",
        "<a href=\"data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==\">x</a>",
        "<details open ontoggle=alert(1)>x</details>",
        "<base href=\"https://evil.example/\">",
        "<meta http-equiv=\"refresh\" content=\"0;url=javascript:alert(1)\">",
        "<link rel=stylesheet href=\"https://tracker.example/x.css\">",
        "<template><script>alert(1)</script></template>",
        "<noscript><p title=\"</noscript><img src=x onerror=alert(1)>\"></noscript>",
        "<table><td><style><img src=x onerror=alert(1)></style></td></table>",
        "<img src=x onerror=alert(1)//",
        "<div title=\"x\" onmouseover=\"alert(1)\">x</div>",
        "<input autofocus onfocus=alert(1)>",
        "[x](javascript:alert(1) \"title\")",
        "[x][ref]\n\n[ref]: javascript:alert(1)",
        "<javascript:alert(1)>",
        "![x](javascript:alert(1))",
    ];

    const FORBIDDEN_TAGS: &[&str] = &[
        "script",
        "svg",
        "math",
        "animate",
        "set",
        "annotation-xml",
        "style",
        "iframe",
        "object",
        "embed",
        "form",
        "button",
        "input",
        "base",
        "meta",
        "link",
        "template",
        "noscript",
        "mglyph",
    ];

    const FORBIDDEN_ATTRIBUTES: &[&str] = &[
        "style",
        "srcdoc",
        "formaction",
        "action",
        "xlink:href",
        "http-equiv",
    ];

    const URL_ATTRIBUTES: &[&str] = &["href", "src", "data", "cite", "poster", "background"];

    /// Splits sanitized, serialized HTML into (tag name, attributes) pairs,
    /// keeping quoted attribute values intact so text inside them is not
    /// mistaken for markup.
    fn parse_tags(html: &str) -> Vec<(String, Vec<(String, String)>)> {
        let mut tags = Vec::new();
        let mut rest = html;

        while let Some(start) = rest.find('<') {
            rest = &rest[start + 1..];
            if rest.starts_with('/') || rest.starts_with('!') {
                continue;
            }

            let name_end = rest
                .find(|c: char| c.is_whitespace() || c == '>' || c == '/')
                .unwrap_or(rest.len());
            let name = rest[..name_end].to_ascii_lowercase();
            rest = &rest[name_end..];

            let mut attributes = Vec::new();
            loop {
                rest = rest.trim_start_matches(|c: char| c.is_whitespace() || c == '/');
                if rest.is_empty() || rest.starts_with('>') {
                    break;
                }

                let attribute_end = rest
                    .find(|c: char| c == '=' || c == '>' || c.is_whitespace())
                    .unwrap_or(rest.len());
                let attribute = rest[..attribute_end].to_ascii_lowercase();
                rest = &rest[attribute_end..];

                let mut value = String::new();
                if let Some(after_equals) = rest.strip_prefix("=\"") {
                    let value_end = after_equals.find('"').unwrap_or(after_equals.len());
                    value = after_equals[..value_end].to_string();
                    rest = &after_equals[(value_end + 1).min(after_equals.len())..];
                }
                attributes.push((attribute, value));
            }

            tags.push((name, attributes));
        }

        tags
    }

    #[test]
    fn known_injection_vectors_are_neutralized() {
        for vector in INJECTION_VECTORS {
            let html = render_markdown_to_safe_html(vector);

            for (tag, attributes) in parse_tags(&html) {
                assert!(
                    !FORBIDDEN_TAGS.contains(&tag.as_str()),
                    "{vector:?} kept <{tag}> in {html:?}"
                );

                for (attribute, value) in attributes {
                    assert!(
                        !attribute.starts_with("on"),
                        "{vector:?} kept event handler {attribute} in {html:?}"
                    );
                    assert!(
                        !FORBIDDEN_ATTRIBUTES.contains(&attribute.as_str()),
                        "{vector:?} kept {attribute} in {html:?}"
                    );

                    if URL_ATTRIBUTES.contains(&attribute.as_str()) {
                        let url: String = value
                            .to_ascii_lowercase()
                            .chars()
                            .filter(|c| !c.is_whitespace())
                            .collect();
                        assert!(
                            !url.starts_with("javascript:")
                                && !url.starts_with("vbscript:")
                                && !url.starts_with("data:text"),
                            "{vector:?} kept unsafe {attribute}={value:?} in {html:?}"
                        );
                    }
                }
            }

            // Mutation XSS shows up as output that changes when parsed and
            // sanitized again; sanitized output must be stable. The reference
            // sanitizer also keeps the generic `dir` attribute Hushmark allows.
            let mut reference = ammonia::Builder::default();
            reference.add_generic_attributes(["dir"]);
            assert_eq!(
                reference.clean(&html).to_string(),
                html,
                "{vector:?} produced unstable output"
            );
        }
    }

    /// Release builds abort on panic, so a document that makes rendering panic
    /// would close Hushmark. Depths stay moderate because sanitizing deeply
    /// nested HTML is quadratic (see the roadmap); this guards crashes, not speed.
    #[test]
    fn pathological_documents_render_without_panicking() {
        const DEPTH: usize = 2_000;
        let documents = [
            ">".repeat(DEPTH) + " deep quote",
            (0..200)
                .map(|level| format!("{}- item\n", "  ".repeat(level)))
                .collect(),
            "<div>".repeat(DEPTH) + "unclosed",
            "</div>".repeat(DEPTH) + "unopened",
            "*a ".repeat(DEPTH) + &"*".repeat(DEPTH),
            "[".repeat(DEPTH) + "x" + &"](u)".repeat(DEPTH),
            "$".repeat(DEPTH),
            "`".repeat(DEPTH),
            format!(
                "|{}\n|{}\n|{}\n",
                "a|".repeat(DEPTH),
                "-|".repeat(DEPTH),
                "b|".repeat(DEPTH)
            ),
            format!(
                "---\na: {}{}\n---\nbody",
                "[".repeat(DEPTH),
                "]".repeat(DEPTH)
            ),
            format!(
                "---\n{}leaf: 1\n---\nbody",
                (0..200)
                    .map(|level| format!("{}k{level}:\n", "  ".repeat(level)))
                    .collect::<String>()
            ),
            "---\n: : :\n\t- [\n---\nbody".to_string(),
            "# ".repeat(DEPTH),
            "```mermaid\n".to_string() + &"graph TD;".repeat(DEPTH),
            "\0\u{feff}\r\n\u{202e}# heading\r\n- [x] \u{1F600}".to_string(),
        ];

        for document in documents {
            render_markdown_to_safe_html(&document);
            render_document_to_safe_html(&document);
        }
    }

    #[test]
    fn resolves_relative_markdown_image_paths_against_document_directory() {
        let fixture = TestFixture::new("relative-image");
        let image_path = fixture.path.join("assets").join("example.png");
        fs::create_dir_all(image_path.parent().expect("image parent")).expect("create image dir");
        fs::write(&image_path, b"fake png").expect("write image");

        let document_path = fixture.path.join("doc.md");
        fs::write(&document_path, "![Example](assets/example.png)").expect("write Markdown");

        let document = load_markdown_file(document_path);
        let html = document.html.expect("rendered HTML");

        assert!(html.contains("src=\"data:image/png;base64,"));
        assert!(html.contains("alt=\"Example\""));
        assert!(!html.contains("assets/example.png"));
    }

    #[test]
    fn resolves_markdown_image_paths_with_spaces() {
        let fixture = TestFixture::new("spaced-image");
        let image_path = fixture
            .path
            .join("assets with spaces")
            .join("image with spaces.jpg");
        fs::create_dir_all(image_path.parent().expect("image parent")).expect("create image dir");
        fs::write(&image_path, b"fake jpg").expect("write image");

        let document_path = fixture.path.join("doc.md");
        fs::write(
            &document_path,
            "![Spaced](<assets with spaces/image with spaces.jpg>)",
        )
        .expect("write Markdown");

        let document = load_markdown_file(document_path);
        let html = document.html.expect("rendered HTML");

        assert!(html.contains("src=\"data:image/jpeg;base64,"));
        assert!(html.contains("alt=\"Spaced\""));
        assert!(!html.contains("image with spaces.jpg"));
    }

    #[test]
    fn resolves_markdown_image_paths_with_unicode_names() {
        let fixture = TestFixture::new("unicode-image");
        let image_path = fixture.path.join("assets").join("שלום.webp");
        fs::create_dir_all(image_path.parent().expect("image parent")).expect("create image dir");
        fs::write(&image_path, b"fake webp").expect("write image");

        let document_path = fixture.path.join("doc.md");
        fs::write(&document_path, "![Hebrew](<assets/שלום.webp>)").expect("write Markdown");

        let document = load_markdown_file(document_path);
        let html = document.html.expect("rendered HTML");

        assert!(html.contains("src=\"data:image/webp;base64,"));
        assert!(html.contains("alt=\"Hebrew\""));
        assert!(!html.contains("שלום.webp"));
    }

    #[test]
    fn keeps_remote_markdown_image_urls_unchanged() {
        let html = render_markdown_to_safe_html("![Remote](https://example.com/image.png)");

        assert!(html.contains("src=\"https://example.com/image.png\""));
        assert!(html.contains("alt=\"Remote\""));
    }

    #[test]
    fn rejects_traversal_and_unsupported_local_markdown_image_paths() {
        let fixture = TestFixture::new("rejected-images");
        let assets_dir = fixture.path.join("assets");
        fs::create_dir_all(&assets_dir).expect("create image dir");
        fs::write(fixture.path.join("secret.png"), b"fake png").expect("write nearby image");
        fs::write(assets_dir.join("notes.txt"), b"not an image").expect("write text");

        let document_path = fixture.path.join("doc.md");
        fs::write(
            &document_path,
            "![Traversal](../secret.png)\n\n![Text](assets/notes.txt)",
        )
        .expect("write Markdown");

        let document = load_markdown_file(document_path);
        let html = document.html.expect("rendered HTML");

        assert!(html.contains("alt=\"Traversal\""));
        assert!(html.contains("alt=\"Text\""));
        assert!(!html.contains("../secret.png"));
        assert!(!html.contains("assets/notes.txt"));
        assert!(!html.contains("data:image/"));
    }

    #[test]
    fn resolves_relative_raw_html_image_paths_against_document_directory() {
        let fixture = TestFixture::new("raw-html-image");
        let assets_dir = fixture.path.join("assets");
        fs::create_dir_all(&assets_dir).expect("create image dir");
        fs::write(assets_dir.join("example.gif"), b"fake gif").expect("write gif");
        fs::write(assets_dir.join("example.png"), b"fake png").expect("write png");
        fs::write(assets_dir.join("example.svg"), b"<svg></svg>").expect("write svg");

        let document_path = fixture.path.join("doc.md");
        fs::write(
            &document_path,
            r#"<img src="./assets/example.gif" alt="Raw GIF">
<img src="assets/example.png" alt="Raw PNG">
<img src="assets/example.svg" alt="Raw SVG">

![Markdown](assets/example.svg)"#,
        )
        .expect("write Markdown");

        let document = load_markdown_file(document_path);
        let html = document.html.expect("rendered HTML");

        assert!(html.contains("src=\"data:image/gif;base64,"));
        assert!(html.contains("src=\"data:image/png;base64,"));
        assert!(html.contains("src=\"data:image/svg+xml;base64,"));
        assert!(html.contains("alt=\"Raw GIF\""));
        assert!(html.contains("alt=\"Raw PNG\""));
        assert!(html.contains("alt=\"Raw SVG\""));
        assert!(html.contains("alt=\"Markdown\""));
        assert!(!html.contains("./assets/example.gif"));
        assert!(!html.contains("assets/example.png"));
        assert!(!html.contains("assets/example.svg"));
    }

    #[test]
    fn keeps_remote_raw_html_image_urls_unchanged() {
        let html = render_markdown_to_safe_html(
            r#"<img src="https://example.com/badge.svg" alt="Remote">"#,
        );

        assert!(html.contains("src=\"https://example.com/badge.svg\""));
        assert!(html.contains("alt=\"Remote\""));
    }

    #[test]
    fn rejects_unsafe_raw_html_image_sources_and_attributes() {
        let fixture = TestFixture::new("unsafe-raw-html-images");
        let assets_dir = fixture.path.join("assets");
        fs::create_dir_all(&assets_dir).expect("create image dir");
        fs::write(fixture.path.join("secret.png"), b"fake png").expect("write nearby image");
        fs::write(assets_dir.join("notes.txt"), b"not an image").expect("write text");

        let document_path = fixture.path.join("doc.md");
        fs::write(
            &document_path,
            r#"<img src="../secret.png" alt="Traversal" onerror="alert(1)" style="width:100px">
<img src="assets/notes.txt" alt="Text">
<img src="file:///C:/Users/example/secret.png" alt="File">
<img src="C:\Users\example\secret.png" alt="Absolute">
<img src="javascript:alert(1)" alt="Script">
<script>alert("xss")</script>"#,
        )
        .expect("write Markdown");

        let document = load_markdown_file(document_path);
        let html = document.html.expect("rendered HTML");

        assert!(html.contains("alt=\"Traversal\""));
        assert!(html.contains("alt=\"Text\""));
        assert!(html.contains("alt=\"File\""));
        assert!(html.contains("alt=\"Absolute\""));
        assert!(html.contains("alt=\"Script\""));
        assert!(!html.contains("../secret.png"));
        assert!(!html.contains("assets/notes.txt"));
        assert!(!html.contains("file:///"));
        assert!(!html.contains("C:\\Users"));
        assert!(!html.contains("javascript:"));
        assert!(!html.contains("onerror"));
        assert!(!html.contains("style="));
        assert!(!html.contains("<script>"));
        assert!(!html.contains("data:image/"));
    }

    #[test]
    fn resolves_raw_html_image_paths_containing_escaped_characters() {
        let fixture = TestFixture::new("raw-html-image-entities");
        fs::write(fixture.path.join("a&b.png"), b"fake png").expect("write png");

        let document_path = fixture.path.join("doc.md");
        fs::write(
            &document_path,
            "<img src=\"a&amp;b.png\" alt=\"Raw\">\n\n![Markdown](a&b.png)",
        )
        .expect("write Markdown");

        let document = load_markdown_file(document_path);
        let html = document.html.expect("rendered HTML");

        assert_eq!(html.matches("src=\"data:image/png;base64,").count(), 2);
        assert!(!html.contains("a&amp;b.png"));
    }

    #[test]
    fn does_not_pass_file_scheme_markdown_images_through() {
        let html = render_markdown_to_safe_html("![File](file:///C:/Users/example/secret.png)");

        assert!(html.contains("alt=\"File\""));
        assert!(!html.contains("file:///"));
        assert!(!html.contains("secret.png"));
        assert!(!html.contains("data:image/"));
    }

    #[test]
    fn no_initial_arg_returns_empty_document() {
        let document = load_initial_document_from_arg(None);

        assert!(document.path.is_none());
        assert!(document.html.is_none());
        assert!(document.error.is_none());
    }

    #[test]
    fn missing_file_returns_error_document() {
        let document = load_markdown_file(env::temp_dir().join("hushmark-missing.md"));

        assert!(document.html.is_none());
        assert!(document
            .error
            .as_deref()
            .is_some_and(|error| error.contains("could not find")));
    }

    #[test]
    fn invalid_utf8_returns_error_document() {
        let path = env::temp_dir().join(format!("hushmark-invalid-{}.md", std::process::id()));

        fs::write(&path, [0xff, 0xfe, 0xfd]).expect("write invalid UTF-8 fixture");
        let document = load_markdown_file(path.clone());
        let _ = fs::remove_file(path);

        assert!(document.html.is_none());
        assert!(document
            .error
            .as_deref()
            .is_some_and(|error| error.contains("UTF-8 Markdown")));
    }

    #[test]
    fn dropped_markdown_file_uses_loader() {
        let path = env::temp_dir().join(format!("hushmark-dropped-{}.md", std::process::id()));

        fs::write(&path, "# Dropped").expect("write dropped Markdown fixture");
        let document = load_dropped_markdown_file(path.clone());
        let _ = fs::remove_file(path);

        assert!(document
            .html
            .as_deref()
            .unwrap_or_default()
            .contains("Dropped"));
        assert!(document.error.is_none());
    }

    #[test]
    fn dropped_non_markdown_file_returns_error_document() {
        let path = env::temp_dir().join("hushmark-dropped.txt");
        let document = load_dropped_markdown_file(path);

        assert!(document.html.is_none());
        assert!(document.error.is_some());
    }

    #[test]
    fn linked_relative_md_document_opens_inside_navigation_root() {
        let fixture = TestFixture::new("linked-md");
        let current_path = fixture.path.join("index.md");
        let target_path = fixture.path.join("chapter-2.md");
        fs::write(&current_path, "# Index").expect("write current");
        fs::write(&target_path, "# Chapter 2").expect("write target");

        let linked =
            load_linked_markdown_file(current_path, fixture.path.clone(), "chapter-2.md".into());

        assert!(linked.fragment.is_none());
        assert!(linked.document.error.is_none());
        assert!(linked
            .document
            .html
            .as_deref()
            .is_some_and(|html| html.contains("Chapter 2")));
        let expected_root = fixture
            .path
            .canonicalize()
            .expect("canonical root")
            .display()
            .to_string();
        assert_eq!(
            linked.document.navigation_root.as_deref(),
            Some(expected_root.as_str())
        );
    }

    #[test]
    fn linked_relative_markdown_document_opens_with_fragment() {
        let fixture = TestFixture::new("linked-markdown-fragment");
        let current_path = fixture.path.join("index.md");
        let target_path = fixture.path.join("setup.markdown");
        fs::write(&current_path, "# Index").expect("write current");
        fs::write(&target_path, "# Setup\n\n## Install Hushmark").expect("write target");

        let linked = load_linked_markdown_file(
            current_path,
            fixture.path.clone(),
            "setup.markdown#install-hushmark".into(),
        );

        assert_eq!(linked.fragment.as_deref(), Some("install-hushmark"));
        assert!(linked.document.error.is_none());
        assert!(linked
            .document
            .html
            .as_deref()
            .is_some_and(|html| html.contains("id=\"install-hushmark\"")));
    }

    #[test]
    fn child_document_can_link_back_up_within_navigation_root() {
        let fixture = TestFixture::new("linked-child-back");
        let nested_dir = fixture.path.join("nested");
        fs::create_dir_all(&nested_dir).expect("create nested dir");
        let root_doc = fixture.path.join("index.md");
        let child_doc = nested_dir.join("child.md");
        fs::write(&root_doc, "# Root\n\n## Back Target").expect("write root");
        fs::write(&child_doc, "# Child").expect("write child");

        let linked = load_linked_markdown_file(
            child_doc,
            fixture.path.clone(),
            "../index.md#back-target".into(),
        );

        assert_eq!(linked.fragment.as_deref(), Some("back-target"));
        assert!(linked.document.error.is_none());
        assert!(linked
            .document
            .html
            .as_deref()
            .is_some_and(|html| html.contains("id=\"back-target\"")));
    }

    #[test]
    fn linked_document_rejects_escape_outside_navigation_root() {
        let fixture = TestFixture::new("linked-escape");
        let outside = fixture
            .path
            .parent()
            .expect("fixture parent")
            .join(format!("hushmark-outside-{}.md", std::process::id()));
        let current_path = fixture.path.join("index.md");
        fs::write(&current_path, "# Index").expect("write current");
        fs::write(&outside, "# Outside").expect("write outside");

        let linked = load_linked_markdown_file(
            current_path,
            fixture.path.clone(),
            format!("../{}", outside.file_name().unwrap().to_string_lossy()),
        );
        let _ = fs::remove_file(outside);

        assert!(linked.document.html.is_none());
        assert!(linked
            .document
            .error
            .as_deref()
            .is_some_and(|error| error.contains("outside")));
    }

    #[test]
    fn linked_document_rejects_absolute_file_and_unsupported_schemes() {
        let fixture = TestFixture::new("linked-rejected-schemes");
        let current_path = fixture.path.join("index.md");
        let target_path = fixture.path.join("target.md");
        fs::write(&current_path, "# Index").expect("write current");
        fs::write(&target_path, "# Target").expect("write target");

        for href in [
            target_path.display().to_string(),
            "file:///C:/Users/example/notes.md".to_string(),
            "https://example.com/notes.md".to_string(),
        ] {
            let linked =
                load_linked_markdown_file(current_path.clone(), fixture.path.clone(), href);

            assert!(linked.document.html.is_none());
            assert!(linked.document.error.is_some());
        }
    }

    #[test]
    fn linked_document_rejects_unsupported_extension_and_malformed_links() {
        let fixture = TestFixture::new("linked-rejected-files");
        let current_path = fixture.path.join("index.md");
        let text_path = fixture.path.join("notes.txt");
        fs::write(&current_path, "# Index").expect("write current");
        fs::write(&text_path, "notes").expect("write text");

        for href in ["notes.txt", "bad%FF.md", ""] {
            let linked = load_linked_markdown_file(
                current_path.clone(),
                fixture.path.clone(),
                href.to_string(),
            );

            assert!(linked.document.html.is_none(), "{href}");
            assert!(linked.document.error.is_some(), "{href}");
        }
    }

    #[test]
    fn loads_local_images_with_a_query_or_fragment() {
        let fixture = TestFixture::new("image-suffix");
        let folder = fixture.path.join("docs");
        fs::create_dir(&folder).expect("create document folder");
        let document_path = folder.join("doc.md");
        fs::write(&document_path, "").expect("write document");
        fs::write(folder.join("a.png"), b"plain").expect("write image");
        fs::write(folder.join("a.png#b.png"), b"hash").expect("write image");
        fs::write(folder.join("notes.txt"), b"text").expect("write text");
        fs::write(fixture.path.join("outside.png"), b"outside").expect("write image");

        let render = |src: &str| {
            super::render_markdown_body_to_safe_html(&format!("![x]({src})"), Some(&document_path))
        };
        let plain = "src=\"data:image/png;base64,cGxhaW4=\"";

        assert!(render("a.png?raw=true").contains(plain));
        assert!(render("a.png#gh-dark-mode-only").contains(plain));
        assert!(render("a.png#b.png").contains("src=\"data:image/png;base64,aGFzaA==\""));
        for rejected in [
            "notes.txt?x=.png",
            "../outside.png?raw=true",
            "missing.png?raw=true",
            "?a.png",
        ] {
            assert!(render(rejected).contains("src=\"\""), "{rejected}");
        }
    }

    #[test]
    fn keeps_authored_anchors_apart_from_heading_ids() {
        let html = render_markdown_to_safe_html(
            "<a name=\"readme-top\"></a>\n<a id=\"intro\" name=\"\"></a>\n\n# Intro\n\n\
             <div id=\"details\" name=\"x\">Text</div>\n\n<p id=\"two words\">Text</p>",
        );

        assert!(html.contains("<a name=\"authored:readme-top\""), "{html}");
        assert!(html.contains("<a id=\"authored:intro\" rel="), "{html}");
        assert!(html.contains("<h1 id=\"intro\" dir=\"auto\">Intro</h1>"));
        assert!(html.contains("<div id=\"authored:details\">Text</div>"));
        assert!(html.contains("<p>Text</p>"));
        assert!(render_markdown_to_safe_html("# authored:intro").contains("id=\"authored-intro\""));
    }

    #[test]
    fn document_versions_follow_the_file() {
        let fixture = TestFixture::new("version");
        let path = fixture.path.join("doc.md");
        assert_eq!(document_version(&path, None), None);
        assert_eq!(load_markdown_file(path.clone()).version, None);

        fs::write(&path, "# One").expect("write document");
        let first = load_markdown_file(path.clone());
        assert!(first.version.is_some());
        assert_eq!(first.version, document_version(&path, None));

        fs::write(&path, "# Longer").expect("write document");
        assert_ne!(first.version, document_version(&path, None));
    }

    #[test]
    fn reloading_keeps_the_navigation_root_and_rejects_other_files() {
        let fixture = TestFixture::new("reload");
        let folder = fixture.path.join("nested");
        fs::create_dir(&folder).expect("create folder");
        let path = folder.join("doc.md");
        let text = folder.join("notes.txt");
        fs::write(&path, "# Title").expect("write document");
        fs::write(&text, "# Notes").expect("write text");
        let root = Some(fixture.path.clone());

        let reloaded = reload_markdown_file(path.clone(), root.clone(), None);
        assert!(reloaded.html.is_some_and(|html| html.contains("Title")));
        assert_eq!(
            reloaded.navigation_root,
            Some(fixture.path.display().to_string())
        );
        assert!(reload_markdown_file(path, None, None)
            .navigation_root
            .is_some());
        assert_eq!(document_version(&text, None), None);
        assert!(document_version(&text, Some(&text)).is_some());

        assert!(reload_markdown_file(text.clone(), root.clone(), None)
            .error
            .is_some());
        assert!(reload_markdown_file(text.clone(), root, Some(&text))
            .html
            .is_some());
    }

    #[test]
    fn malformed_raw_html_cannot_take_a_heading_id() {
        for tag in ["div", "p", "table"] {
            let html = render_markdown_to_safe_html(&format!("<{tag}\n\n# Intro\n\n## Next"));

            assert!(!html.contains("id=\"intro\""), "{html}");
            assert!(!html.contains("hushmark-token"), "{html}");
            assert!(html.contains("<h2 id=\"next\""), "{html}");
        }
    }

    #[test]
    fn ignores_a_leading_byte_order_mark() {
        for source in ["# Title\n\nText", "---\ntitle: Guide\n---\n# Title"] {
            assert_eq!(
                render_document_to_safe_html(&format!("\u{feff}{source}")),
                render_document_to_safe_html(source),
            );
        }
    }

    /// Writes every example document as rendered and sanitized by Rust into
    /// `e2e/fixtures`, so the browser tests exercise real reader output.
    #[test]
    #[ignore = "run by `npm run test:e2e`"]
    fn export_rendered_examples_for_browser_tests() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
        let examples = root.join("examples");
        let output = root.join("e2e").join("fixtures");
        let _ = fs::remove_dir_all(&output);

        let mut pending = vec![examples.clone()];
        let mut names = Vec::new();
        while let Some(dir) = pending.pop() {
            for entry in fs::read_dir(dir).expect("read examples directory") {
                let path = entry.expect("read examples entry").path();
                if path.is_dir() {
                    pending.push(path);
                } else if is_markdown_path(&path) {
                    let name = path
                        .strip_prefix(&examples)
                        .expect("example path")
                        .to_string_lossy()
                        .replace('\\', "/");
                    let html = load_markdown_file(path.clone())
                        .html
                        .unwrap_or_else(|| panic!("render {name}"));
                    let target = output.join(format!("{name}.html"));
                    fs::create_dir_all(target.parent().expect("fixture directory"))
                        .expect("create fixture directory");
                    fs::write(target, html).expect("write fixture");
                    names.push(name);
                }
            }
        }

        names.sort();
        let index = names
            .iter()
            .map(|name| format!("{name:?}"))
            .collect::<Vec<_>>()
            .join(",");
        fs::write(output.join("index.json"), format!("[{index}]")).expect("write index");
    }

    struct TestFixture {
        path: std::path::PathBuf,
    }

    impl TestFixture {
        fn new(name: &str) -> Self {
            let path = env::temp_dir().join(format!("hushmark-{name}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&path);
            fs::create_dir_all(&path).expect("create fixture directory");
            Self { path }
        }
    }

    impl Drop for TestFixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.path);
        }
    }
}
