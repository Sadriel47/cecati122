import { useState, useCallback } from 'react';
import {
  getAllPostsAdmin,
  savePost as savePostToDb,
  deletePost as deletePostFromDb,
  togglePostStatus
} from '../../services/db';
import {
  applySavedPostToList,
  applyToggledStatusToList,
  applyDeletedEntityFromList,
} from '../../utils/adminMutationState';

export function useAdminNews({ showToast, setConfirmModal, fetchStorageInfo }) {
  const [posts, setPosts] = useState([]);
  const [loadingPosts, setLoadingPosts] = useState(false);
  const [postsError, setPostsError] = useState(null);
  const [isPostModalOpen, setIsPostModalOpen] = useState(false);
  const [currentPost, setCurrentPost] = useState(null);
  const [savingPost, setSavingPost] = useState(false);

  const [postTitle, setPostTitle] = useState('');
  const [postSlug, setPostSlug] = useState('');
  const [postExcerpt, setPostExcerpt] = useState('');
  const [postContent, setPostContent] = useState('');
  const [postCategory, setPostCategory] = useState('Noticias Generales');
  const [postImage, setPostImage] = useState('');
  const [postImageFile, setPostImageFile] = useState(null);
  const [postAuthor, setPostAuthor] = useState('Dirección CECATI 122');
  const [postStatus, setPostStatus] = useState('published');
  const [postPinned, setPostPinned] = useState(false);
  const [postPublishedAt, setPostPublishedAt] = useState('');
  const [postTags, setPostTags] = useState('');

  const fetchPosts = useCallback(async ({ forceRefresh = false } = {}) => {
    setLoadingPosts(true);
    setPostsError(null);
    try {
      const data = await getAllPostsAdmin({ forceRefresh });
      setPosts(data);
    } catch (err) {
      setPostsError(err?.message || "No se pudieron cargar las noticias.");
      showToast?.("Error cargando noticias", "error");
    } finally {
      setLoadingPosts(false);
    }
  }, [showToast]);

  const openPostModal = (post = null) => {
    setCurrentPost(post);
    setPostImageFile(null);
    if (post) {
      setPostTitle(post.title || '');
      setPostSlug(post.slug || '');
      setPostExcerpt(post.excerpt || '');
      setPostContent(post.content || '');
      setPostCategory(post.category || 'Noticias Generales');
      setPostImage(post.featuredImage || '');
      setPostAuthor(post.author || 'Dirección CECATI 122');
      setPostStatus(post.status || 'published');
      setPostPinned(!!post.pinned);
      setPostPublishedAt(post.publishedAt || new Date().toISOString().split('T')[0]);
      setPostTags(post.tags ? post.tags.join(', ') : '');
    } else {
      setPostTitle('');
      setPostSlug('');
      setPostExcerpt('');
      setPostContent('');
      setPostCategory('Noticias Generales');
      setPostImage('https://images.unsplash.com/photo-1523240795612-9a054b0db644?q=80');
      setPostAuthor('Dirección CECATI 122');
      setPostStatus('published');
      setPostPinned(false);
      setPostPublishedAt(new Date().toISOString().split('T')[0]);
      setPostTags('Inscripciones, Cursos, CECATI 122');
    }
    setIsPostModalOpen(true);
  };

  const closePostModal = () => {
    setIsPostModalOpen(false);
    setCurrentPost(null);
    setPostImageFile(null);
  };

  const handleSavePost = async (e) => {
    e.preventDefault();
    if (savingPost) return;
    setSavingPost(true);
    const postData = {
      title: postTitle,
      slug: postSlug.trim(),
      excerpt: postExcerpt,
      content: postContent,
      category: postCategory,
      featuredImage: postImage,
      ...(currentPost?.featuredImage ? { previousImage: currentPost.featuredImage } : {}),
      author: postAuthor,
      status: postStatus,
      pinned: postPinned,
      publishedAt: postPublishedAt,
      tags: postTags ? postTags.split(',').map(t => t.trim()).filter(Boolean) : [],
    };
    if (currentPost) postData.id = currentPost.id;

    try {
      const saved = await savePostToDb(postData, postImageFile);
      setPosts((prev) => applySavedPostToList(prev, saved, currentPost));
      if (saved?.storageCleanupWarning) {
        showToast?.(`Noticia guardada, pero ${saved.storageCleanupWarning}`, "error");
      } else {
        showToast?.(currentPost ? "Noticia actualizada" : "Noticia creada con éxito");
      }
      closePostModal();
    } catch (err) {
      showToast?.(err?.message || "Error al guardar la noticia", "error");
    } finally {
      setSavingPost(false);
    }
  };

  const handleTogglePostStatus = async (id, currentStatus) => {
    try {
      const resultStatus = await togglePostStatus(id, currentStatus);
      const nextStatus = typeof resultStatus === 'string'
        ? resultStatus
        : (currentStatus === 'published' ? 'draft' : 'published');
      setPosts((prev) => applyToggledStatusToList(prev, id, nextStatus));
      showToast?.("Estado de noticia actualizado");
    } catch (err) {
      showToast?.(err?.message || "Error al cambiar estado de la noticia", "error");
    }
  };

  const handleDeletePost = (id, title) => {
    setConfirmModal?.({
      open: true,
      title: '¿Eliminar Noticia?',
      message: `¿Estás seguro de eliminar la noticia "${title}"?`,
      actionText: 'Eliminar Noticia',
      onConfirm: async () => {
        try {
          await deletePostFromDb(id);
          setPosts((prev) => applyDeletedEntityFromList(prev, id));
          showToast?.("Noticia eliminada con éxito");
        } catch (err) {
          showToast?.(err?.message || "Error al eliminar noticia", "error");
        }
      }
    });
  };

  return {
    posts,
    loadingPosts,
    postsError,
    fetchPosts,
    isPostModalOpen,
    currentPost,
    savingPost,
    openPostModal,
    closePostModal,
    handleSavePost,
    handleTogglePostStatus,
    handleDeletePost,
    postTitle, setPostTitle,
    postSlug, setPostSlug,
    postExcerpt, setPostExcerpt,
    postContent, setPostContent,
    postCategory, setPostCategory,
    postImage, setPostImage,
    setPostImageFile,
    postAuthor, setPostAuthor,
    postStatus, setPostStatus,
    postPinned, setPostPinned,
    postPublishedAt, setPostPublishedAt,
    postTags, setPostTags
  };
}
