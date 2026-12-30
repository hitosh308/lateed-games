import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { gfm } from 'micromark-extension-gfm';
import {
  markdownLinkAllowed, newsImageError, newsImageId, newsImageMarkdown,
} from '../../src/lib/content/news-markdown.ts';

const parseMarkdown = (body) => fromMarkdown(body, {
  extensions: [gfm()],
  mdastExtensions: [gfmFromMarkdown()],
});

export function validateNewsBody(body, links, approved) {
  const urls = new Set(links?.map(({ url }) => url));
  const root = parseMarkdown(body);
  function visit(node, parent, grandparent) {
    if (node.type === 'html') throw new Error('本文に HTML は使用できません。');
    if (node.type === 'heading' && node.depth === 1) throw new Error('本文の見出しは ## から始めてください。');
    if (node.type === 'imageReference') throw new Error('画像は承認済み素材を段落間に挿入してください。');
    if (node.type === 'image') {
      const standalone = parent.type === 'paragraph' && parent.children.length === 1 && grandparent === root;
      const error = newsImageError(node, standalone, id => approved.has(id));
      if (error) throw new Error(error);
    }
    if ((node.type === 'link' || node.type === 'definition') && !markdownLinkAllowed(node.url, urls)) {
      throw new Error('本文の外部リンクは、この言語の「承認済み外部リンク」に同じ URL を登録してください。');
    }
    node.children?.forEach(child => visit(child, node, parent));
  }
  visit(root);
}

function placements(body) {
  if (!body.includes('news-image:')) return [];
  return parseMarkdown(body).children.flatMap((block) => {
    if (block.type !== 'paragraph' || block.children.length !== 1) return [];
    const [image] = block.children;
    const id = image.type === 'image' && newsImageId(image.url);
    if (!id) return [];
    return [{ id, start: block.position.start.offset, end: block.position.end.offset }];
  });
}

export function registerNewsBody(CMS, h, createClass, loadImages) {
  CMS.registerWidget('news-body', createClass({
    getInitialState() {
      return { images: [], selected: '', loading: true, error: false };
    },
    componentDidMount() {
      this.active = true;
      this.load();
    },
    componentWillUnmount() {
      this.active = false;
    },
    async load() {
      this.setState({ loading: true, error: false });
      try {
        const images = await loadImages();
        if (this.active) this.setState({ images, loading: false });
      } catch {
        if (this.active) this.setState({ loading: false, error: true });
      }
    },
    insert() {
      const body = this.props.value ?? '';
      const at = this.textarea.selectionStart;
      const before = body.slice(0, at);
      const after = body.slice(at);
      const block = newsImageMarkdown(this.state.selected);
      const prefix = before && !before.endsWith('\n\n') ? '\n\n' : '';
      const suffix = after.startsWith('\n\n') ? '' : '\n\n';
      const caret = at + prefix.length + block.length + suffix.length;
      this.change(before + prefix + block + suffix + after, caret);
    },
    change(body, caret) {
      this.props.onChange(body);
      requestAnimationFrame(() => {
        this.textarea?.focus();
        this.textarea?.setSelectionRange(caret, caret);
      });
    },
    reorder(body, first, second) {
      this.change(
        body.slice(0, first.start) + body.slice(second.start, second.end) + body.slice(first.end, second.start)
          + body.slice(first.start, first.end) + body.slice(second.end),
        first.start,
      );
    },
    render() {
      const { forID, value = '', onChange, onFocus, onBlur, classNameWrapper } = this.props;
      const { images, selected, loading, error } = this.state;
      const body = value ?? '';
      const figures = placements(body);
      const selectId = forID + '-image';
      const button = (label, onClick, disabled) => h('button', { type: 'button', onClick, disabled }, label);

      return h('div', { className: 'news-body-editor' },
        h('textarea', {
          id: forID, value: body, rows: 10, className: classNameWrapper,
          ref: node => { this.textarea = node; },
          onFocus, onBlur, onChange: event => onChange(event.target.value),
        }),
        h('div', { className: 'news-body-toolbar' },
          h('label', { htmlFor: selectId }, '本文に挿入する承認済み画像'),
          h('select', {
            id: selectId, value: selected, disabled: loading || error,
            onChange: event => this.setState({ selected: event.target.value }),
          },
          h('option', { value: '' }, loading ? '読み込み中' : '素材を選択'),
          ...images.map(({ id, caption }) => h('option', { key: id, value: id }, `${caption.ja} (${id})`))),
          button('カーソル位置に挿入', this.insert, !selected),
          error && h('span', { role: 'status' }, '承認済み素材を取得できませんでした。'),
          error && button('素材を再取得', this.load),
        ),
        figures.length > 0 && h('ol', { className: 'news-body-placements', 'aria-label': '本文画像の掲載順' },
          ...figures.map((figure, index) => h('li', { key: figure.start },
            h('span', null, figure.id),
            button(`${index + 1}枚目を上へ`, () => this.reorder(body, figures[index - 1], figure), index === 0),
            button(`${index + 1}枚目を下へ`, () => this.reorder(body, figure, figures[index + 1]), index === figures.length - 1),
            button(`${index + 1}枚目を取り外す`, () => this.change(body.slice(0, figure.start) + body.slice(figure.end), figure.start)),
          ))),
      );
    },
  }));
}
