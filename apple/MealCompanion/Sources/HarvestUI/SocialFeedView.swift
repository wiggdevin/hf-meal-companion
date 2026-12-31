import SwiftUI
import AVKit
import MealCore
import MealAPI

@MainActor
@Observable
final class FeedPlayerController {
    private(set) var activePostId: String?
    private(set) var player: AVPlayer?
    var isMuted = false { didSet { player?.isMuted = isMuted } }
    private var loopTask: Task<Void, Never>?
    func activate(post: SocialPost?) {
        guard let post, post.mediaType == .video, let url = URL(string: post.mediaUrl) else { stop(); activePostId = post?.id; return }
        if activePostId == post.id, let player { player.play(); return }
        stop(); activePostId = post.id
        let item = AVPlayerItem(url: url), p = AVPlayer(playerItem: item)
        p.isMuted = isMuted; p.actionAtItemEnd = .none; player = p; p.play()
        loopTask = Task { @MainActor [weak p] in
            for await _ in NotificationCenter.default.notifications(named: .AVPlayerItemDidPlayToEndTime, object: item) {
                guard !Task.isCancelled, let p else { break }
                await p.seek(to: .zero); p.play()
            }
        }
    }
    func togglePlayPause() {
        guard let player else { return }
        if player.timeControlStatus == .playing { player.pause() } else { player.play() }
    }
    func stop() { loopTask?.cancel(); loopTask = nil; player?.pause(); player = nil }
}

private enum FeedPostAction { case togglePlay, toggleMute, like, save, comment, shareDM, openRecipe, follow, report, block }

public struct SocialFeedView: View {
    private struct FeedState {
        var filter: SocialFeedFilter = .forYou
        var circles: [SocialCircle] = []
        var selectedCircleSlug: String?; var cityQuery = ""; var appliedCity = ""
        var posts: [SocialPost] = []
        var nextCursor: String?; var activePostId: String?; var isLoading = false
        var errorMessage: String?; var noticeMessage: String? }
    private struct SheetState {
        var showSignIn = false; var showComposer = false; var showReportAlert = false
        var commentsPost: SocialPost?; var sharePost: SocialPost?; var recipePost: SocialPost?; var reportTarget: SocialPost?
        var reportReason = "Unsafe or inaccurate eating content"
    }
    @Bindable var model: CompanionModel
    @State private var f = FeedState()
    @State private var s = SheetState()
    @State private var playerController = FeedPlayerController()
    public init(model: CompanionModel) { self.model = model }
    public var body: some View {
        VStack(spacing: 0) { filterHeader; if !model.isSignedIn { signedOutView } else { feedBody } }
            .background(HarvestTheme.groundDark.ignoresSafeArea(edges: .bottom)).harvestNav("JADOS").toolbar {
                ToolbarItemGroup(placement: .primaryAction) {
                    if model.isSignedIn {
                        Button { s.showComposer = true } label: { icon("plus.circle.fill", "Create post", "Opens the post composer") }
                        NavigationLink { SocialMessagesView(model: model) } label: {
                            icon("paperplane", "Messages", "Opens your direct messages inbox")
                        }
                        NavigationLink { SocialProfileView(model: model) } label: {
                            icon("person.crop.circle", "Social profile", "Opens your JADOS profile, tribe, and circles")
                        }
                    }
                    SettingsToolbarButton(model: model)
                }
            }.task(id: "\(model.accountEpoch)-\(model.isSignedIn)") {
                if model.isSignedIn { await reloadFeed() } else { f.posts = []; playerController.stop() }
            }.onDisappear { playerController.stop() }.onChange(of: f.activePostId) { _, newId in
                playerController.activate(post: f.posts.first { $0.id == newId })
                if let newId, f.posts.last?.id == newId, f.nextCursor != nil { Task { await loadMore() } }
            }.signInSheet($s.showSignIn, model: model).sheet(isPresented: $s.showComposer) {
                NavigationStack { SocialComposerView(model: model) { f.posts.insert($0, at: 0); selectActive($0); s.showComposer = false } }
            }.sheet(item: $s.commentsPost) { post in
                NavigationStack { SocialCommentsSheet(model: model, post: post) { d in
                    if let i = f.posts.firstIndex(where: { $0.id == post.id }) { f.posts[i].commentsCount += d }
                } }
            }.sheet(item: $s.sharePost) { post in
                NavigationStack { DMComposerSheet(model: model, sharedPost: post) {
                    f.noticeMessage = "Shared @\(post.authorHandle)'s post via DM."; s.sharePost = nil
                } }
            }.sheet(item: $s.recipePost) { post in
                if let recipe = post.recipe { NavigationStack { RecipeDetailSheet(post: post, recipe: recipe) } }
            }.alert("Report post", isPresented: $s.showReportAlert, presenting: s.reportTarget) { post in
                TextField("Reason", text: $s.reportReason)
                Button("Submit report", role: .destructive) { Task { await report(post, reason: s.reportReason) } }
                Button("Cancel", role: .cancel) {}
            } message: { Text("Report @\($0.authorHandle)'s post for moderation review.") }
    }
    private func icon(_ name: String, _ label: String, _ hint: String) -> some View {
        Image(systemName: name).accessibleTouchTarget().accessibilityLabel(label).accessibilityHint(hint)
    }
    private func applyCity(_ raw: String) { f.appliedCity = raw.trimmed; Task { await reloadFeed() } }
    private func chipRow<T: Identifiable>(_ items: [T], spacing: CGFloat, _ title: @escaping (T) -> String,
                                          isSelected: @escaping (T) -> Bool, style: HarvestTokens.TypeStyle = HarvestTheme.T.labelMd,
                                          bg: Color = HarvestTheme.ink, _ onSelect: @escaping (T) -> Void) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: spacing) {
                ForEach(items) { item in
                    HarvestChipButton(title: title(item), selected: isSelected(item), style: style, selectedBg: bg) { onSelect(item) }
                }
            }.padding(.horizontal, HarvestTheme.S.md)
        }
    }
    private var filterHeader: some View {
        VStack(spacing: HarvestTheme.S.xs) {
            chipRow(SocialFeedFilter.allCases, spacing: HarvestTheme.S.sm, \.title, isSelected: { f.filter == $0 }) {
                f.filter = $0; Task { await reloadFeed() }
            }
            if f.filter == .circles, !f.circles.isEmpty {
                let keyNow = f.selectedCircleSlug ?? f.circles.first(where: \.isMember)?.slug ?? f.circles.first?.slug
                chipRow(f.circles, spacing: HarvestTheme.S.xs, \.name, isSelected: { keyNow == ($0.slug ?? $0.id) },
                        style: HarvestTheme.T.eyebrowSm, bg: HarvestTheme.clay) {
                    f.selectedCircleSlug = $0.slug ?? $0.id; Task { await reloadFeed() }
                }
            }
            AdaptiveStack(spacing: HarvestTheme.S.sm) {
                HStack(spacing: HarvestTheme.S.xs) {
                    Image(systemName: "mappin.and.ellipse").foregroundStyle(HarvestTheme.textMuted).accessibilityHidden(true)
                    TextField("", text: $f.cityQuery,
                              prompt: Text("Filter by city (e.g. LA)").foregroundStyle(HarvestTheme.textMuted))
                        .autocorrectionDisabled().foregroundStyle(HarvestTheme.ink)
                        .accessibilityLabel("Filter by city").onSubmit { applyCity(f.cityQuery) }
                    if !f.cityQuery.isEmpty {
                        Button { f.cityQuery = ""; applyCity("") } label: {
                            Image(systemName: "xmark.circle.fill").foregroundStyle(HarvestTheme.textMuted).accessibleTouchTarget()
                        }.buttonStyle(.plain).accessibilityLabel("Clear city filter")
                    }
                }.padding(.horizontal, HarvestTheme.S.md).frame(minHeight: HarvestTheme.S.touchTarget)
                .background(HarvestTheme.field, in: Capsule())
                Button { applyCity(f.cityQuery) } label: {
                    Text("Go").typeStyle(HarvestTheme.T.labelMd).padding(.horizontal, HarvestTheme.S.md)
                        .accessibleTouchTarget().foregroundStyle(HarvestTheme.ink).background(HarvestTheme.recess, in: Capsule())
                }.buttonStyle(.plain).accessibilityLabel("Apply city filter")
            }.padding(.horizontal, HarvestTheme.S.md)
        }.padding(.vertical, HarvestTheme.S.sm).background(HarvestTheme.ground)
    }
    private var signedOutView: some View {
        ScrollView {
            SignedOutCard( eyebrow: "Just A Dash Of Sugar", title: "Join the JADOS Feed",
                bodyText: "Sign in to watch Sweet & Salty meal reels, save recipes, join city circles, and share verified Flex Chips.",
                buttonTitle: "Sign in", onSignIn: { s.showSignIn = true }).padding(HarvestTheme.S.lg)
        }.background(HarvestTheme.ground)
    }
    @ViewBuilder private var feedBody: some View {
        if model.sessionNeedsReauth {
            ReauthPromptBanner(pendingCount: model.pendingCount) { s.showSignIn = true }
                .padding(HarvestTheme.S.md).background(HarvestTheme.ground)
        }
        if let msg = f.noticeMessage {
            StatusBanner(msg, tone: .info).padding(.horizontal, HarvestTheme.S.md).padding(.top, HarvestTheme.S.xs)
        }
        if let err = f.errorMessage {
            StatusBanner(err, tone: .error).padding(.horizontal, HarvestTheme.S.md).padding(.top, HarvestTheme.S.xs)
        }
        if f.isLoading && f.posts.isEmpty {
            VStack(spacing: HarvestTheme.S.md) {
                ProgressView().tint(HarvestTheme.bone)
                Text("Loading JADOS feed…").typeStyle(HarvestTheme.T.bodyMd).foregroundStyle(HarvestTheme.bone)
            }.frame(maxWidth: .infinity, maxHeight: .infinity)
        } else if f.posts.isEmpty {
            VStack(alignment: .leading, spacing: HarvestTheme.S.md) {
                Eyebrow(f.filter.title)
                Text("No posts here yet").typeStyle(HarvestTheme.T.headingSm).foregroundStyle(HarvestTheme.ink)
                Text(f.appliedCity.isEmpty ? "Be the first in your tribe to share a meal photo or video."
                    : "No posts matched city “\(f.appliedCity)”. Clear the city filter or post something local.")
                    .typeStyle(HarvestTheme.T.bodyMd).foregroundStyle(HarvestTheme.textSecondary)
                HStack(spacing: HarvestTheme.S.sm) {
                    Button("Create Post") { s.showComposer = true }.buttonStyle(PillButtonStyle())
                    Button("Refresh") { Task { await reloadFeed() } }.buttonStyle(PillButtonStyle(prominent: false))
                }
            }.harvestCard().padding(HarvestTheme.S.lg).frame(maxWidth: .infinity, maxHeight: .infinity).background(HarvestTheme.ground)
        } else {
            GeometryReader { geo in
                ScrollView(.vertical, showsIndicators: false) {
                    LazyVStack(spacing: 0) {
                        ForEach(f.posts) { post in
                            SocialFeedPostCard( post: post,
                                isActive: f.activePostId == post.id || (f.activePostId == nil && f.posts.first?.id == post.id),
                                player: f.activePostId == post.id ? playerController.player : nil, isMuted: playerController.isMuted
                            ) { handle($0, for: post) }.frame(width: geo.size.width, height: max(420, geo.size.height)).id(post.id)
                        }
                    }.scrollTargetLayout()
                }.scrollTargetBehavior(.paging).scrollPosition(id: $f.activePostId)
            }
        }
    }
    private func handle(_ action: FeedPostAction, for post: SocialPost) {
        switch action {
        case .togglePlay: playerController.togglePlayPause()
        case .toggleMute: playerController.isMuted.toggle()
        case .like: Task { await toggleLike(post) }
        case .save: Task { await toggleSave(post) }
        case .comment: s.commentsPost = post
        case .shareDM: s.sharePost = post
        case .openRecipe: s.recipePost = post
        case .follow: Task { await toggleFollow(post) }
        case .report: s.reportTarget = post; s.showReportAlert = true
        case .block: Task { await blockAuthor(post) }
        }
    }
    private func reloadFeed() async {
        f.isLoading = true; f.errorMessage = nil; f.noticeMessage = nil; defer { f.isLoading = false }
        do {
            let api = try model.apiClient()
            var activeCircle: String?
            if f.filter == .circles {
                if f.circles.isEmpty { f.circles = (try? await api.fetchSocialCircles()) ?? [] }
                activeCircle = f.selectedCircleSlug ?? f.circles.first(where: \.isMember)?.slug
                    ?? f.circles.first?.slug ?? f.circles.first?.id
                f.selectedCircleSlug = activeCircle
            }
            let city = f.appliedCity.isEmpty ? nil : f.appliedCity
            let res = try await api.fetchSocialFeed(filter: f.filter, circle: activeCircle, city: city)
            f.posts = res.posts; f.nextCursor = res.nextCursor; selectActive(f.posts.first)
        } catch {
            f.errorMessage = model.formatAPIError(error, subject: "Community", fallback: "Couldn't load the community feed. Try again.")
        }
    }
    private func loadMore() async {
        guard let cursor = f.nextCursor, !f.isLoading else { return }
        f.isLoading = true; defer { f.isLoading = false }
        if let res = try? await model.apiClient().fetchSocialFeed(
            filter: f.filter, circle: f.filter == .circles ? f.selectedCircleSlug : nil,
            city: f.appliedCity.isEmpty ? nil : f.appliedCity, cursor: cursor) {
            let seen = Set(f.posts.map(\.id))
            f.posts.append(contentsOf: res.posts.filter { !seen.contains($0.id) }); f.nextCursor = res.nextCursor
        }
    }
    private func selectActive(_ post: SocialPost?) {
        f.activePostId = post?.id
        if let post { playerController.activate(post: post) } else { playerController.stop() }
    }
    private func interact(_ postID: String, _ req: SocialInteractionRequest, onError: (() -> Void)? = nil,
                          onSuccess: (SocialInteractionResponse) -> Void = { _ in }) async {
        do { onSuccess(try await model.apiClient().interactSocialPost(postId: postID, request: req)) }
        catch {
            onError?()
            f.errorMessage = model.formatAPIError(error, subject: "Community", fallback: "Couldn't complete that action. Try again.")
        }
    }
    private func toggleLike(_ post: SocialPost) async {
        guard let snap = SocialFeedMutationHelper.beginLikeToggle(posts: &f.posts, postID: post.id) else { return }
        await interact(post.id, SocialInteractionRequest(action: snap.wasLiked ? .unlike : .like),
                       onError: { SocialFeedMutationHelper.rollbackLikeToggle(posts: &f.posts, postID: post.id, snapshot: snap) },
                       onSuccess: {
                           SocialFeedMutationHelper.finishLikeToggle(posts: &f.posts, postID: post.id, serverIsLiked: $0.isLiked)
                       })
    }
    private func toggleSave(_ post: SocialPost) async {
        switch SocialFeedMutationHelper.beginSaveRecipe(posts: &f.posts, postID: post.id) {
        case .missing: return
        case .alreadySaved: f.noticeMessage = "Already saved to your JADOS recipes."
        case .noRecipe: f.noticeMessage = "Only posts with an attached recipe can be saved."
        case .started(let snap):
            await interact(post.id, SocialInteractionRequest(action: .saveRecipe),
                           onError: { SocialFeedMutationHelper.rollbackSaveRecipe(posts: &f.posts, postID: post.id, snapshot: snap) },
                           onSuccess: {
                               SocialFeedMutationHelper.finishSaveRecipe(posts: &f.posts, postID: post.id, serverIsSaved: $0.isSaved)
                               f.noticeMessage = "Saved recipe to your collection."
                           })
        }
    }
    private func toggleFollow(_ post: SocialPost) async {
        let cur = f.posts.first { $0.id == post.id } ?? post, author = cur.authorId, was = cur.isFollowingAuthor
        SocialFeedMutationHelper.applyFollowState(posts: &f.posts, authorID: author, isFollowing: !was)
        await interact(post.id, SocialInteractionRequest(action: was ? .unfollow : .follow),
                       onError: { SocialFeedMutationHelper.applyFollowState(posts: &f.posts, authorID: author, isFollowing: was) },
                       onSuccess: {
                           if let v = $0.isFollowing {
                               SocialFeedMutationHelper.applyFollowState(posts: &f.posts, authorID: author, isFollowing: v)
                           }
                       })
    }
    private func report(_ post: SocialPost, reason: String) async {
        await interact(post.id, SocialInteractionRequest(action: .report, reason: reason), onSuccess: { _ in
            f.noticeMessage = "Reported post for review."
        })
    }
    private func blockAuthor(_ post: SocialPost) async {
        let cur = f.posts.first { $0.id == post.id } ?? post
        await interact(post.id, SocialInteractionRequest(action: .block), onSuccess: { _ in
            f.posts.removeAll { $0.authorId == cur.authorId }
            selectActive(f.posts.first { $0.id == f.activePostId } ?? f.posts.first)
            f.noticeMessage = "Blocked @\(cur.authorHandle)."
        })
    }
}

private struct SocialFeedPostCard: View {
    let post: SocialPost
    let isActive: Bool
    let player: AVPlayer?; let isMuted: Bool
    let onAction: (FeedPostAction) -> Void
    var body: some View {
        ZStack(alignment: .bottom) {
            mediaLayer
            LinearGradient(colors: [.clear, .black.opacity(0.25), .black.opacity(0.82)], startPoint: .center, endPoint: .bottom)
                .allowsHitTesting(false).accessibilityHidden(true)
            HStack(alignment: .bottom, spacing: HarvestTheme.S.md) {
                metadataColumn; Spacer(minLength: HarvestTheme.S.sm); actionRail
            }.padding(HarvestTheme.S.lg)
        }.background(HarvestTheme.groundDark).clipped()
    }
    @ViewBuilder private var mediaLayer: some View {
        if post.mediaType == .video, let player, isActive {
            ZStack(alignment: .topTrailing) {
                VideoPlayer(player: player).onTapGesture { onAction(.togglePlay) }
                    .accessibilityLabel("Meal video by @\(post.authorHandle)").accessibilityHint("Double tap to toggle playback")
                    .accessibilityAction(named: "Play or Pause") { onAction(.togglePlay) }
                Button { onAction(.toggleMute) } label: {
                    Image(systemName: isMuted ? "speaker.slash.fill" : "speaker.wave.2.fill")
                        .foregroundStyle(HarvestTheme.bone).accessibleTouchTarget()
                        .background(Color.black.opacity(0.55), in: Circle())
                }.padding(HarvestTheme.S.md).accessibilityLabel(isMuted ? "Unmute video" : "Mute video")
            }
        } else if let raw = (post.mediaType == .video ? post.thumbnailUrl : nil) ?? (post.mediaUrl.isEmpty ? nil : post.mediaUrl),
                  let url = URL(string: raw) {
            ZStack {
                AsyncImage(url: url) { phase in
                    switch phase {
                    case .success(let img):
                        img.resizable().scaledToFill()
                            .accessibilityLabel("\(post.mediaType == .video ? "Video thumbnail" : "Meal photo") by @\(post.authorHandle)")
                    case .failure:
                        VStack(spacing: HarvestTheme.S.sm) {
                            Image(systemName: post.mediaType == .video ? "video.slash" : "photo")
                                .font(.largeTitle).accessibilityHidden(true)
                            Text("Media unavailable").typeStyle(HarvestTheme.T.bodySm)
                        }.foregroundStyle(HarvestTheme.ash).accessibilityElement(children: .combine)
                    default: ProgressView().tint(HarvestTheme.bone).accessibilityLabel("Loading media")
                    }
                }
                if post.mediaType == .video {
                    Image(systemName: "play.circle.fill").font(.system(size: 52))
                        .foregroundStyle(HarvestTheme.bone.opacity(0.9)).accessibilityHidden(true)
                }
            }.frame(maxWidth: .infinity, maxHeight: .infinity).clipped()
        } else {
            ZStack {
                LinearGradient(
                    colors: [post.tribe == .sweet ? HarvestTheme.clay.opacity(0.45) : HarvestTheme.tealLink.opacity(0.55),
                             HarvestTheme.groundDark], startPoint: .topLeading, endPoint: .bottomTrailing).accessibilityHidden(true)
                VStack(spacing: HarvestTheme.S.md) {
                    Image(systemName: post.mediaType == .recipe ? "fork.knife.circle.fill" : "sparkles")
                        .font(.system(size: 48)).foregroundStyle(HarvestTheme.bone.opacity(0.85)).accessibilityHidden(true)
                    if let title = post.recipe?.title {
                        Text(title).typeStyle(HarvestTheme.T.displayMd).foregroundStyle(HarvestTheme.bone)
                            .multilineTextAlignment(.center).padding(.horizontal, HarvestTheme.S.xl)
                    }
                }
            }.frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }
    private var metadataColumn: some View {
        let details = HarvestAccessibility.socialPostDetailsSummary(city: post.city, caption: post.caption, tags: post.tags)
        return VStack(alignment: .leading, spacing: HarvestTheme.S.sm) {
            AdaptiveStack(spacing: HarvestTheme.S.sm) {
                HStack(spacing: HarvestTheme.S.sm) {
                    Text("@\(post.authorHandle)").typeStyle(HarvestTheme.T.headingSm)
                        .foregroundStyle(HarvestTheme.bone).accessibilityAddTraits(.isHeader)
                    JadasTribeBadge(post.tribe)
                }
                Button { onAction(.follow) } label: {
                    Text(post.isFollowingAuthor ? "Following" : "Follow").typeStyle(HarvestTheme.T.eyebrowSm)
                        .padding(.horizontal, HarvestTheme.S.md).accessibleTouchTarget()
                        .foregroundStyle(post.isFollowingAuthor ? HarvestTheme.bone : HarvestTheme.ink)
                        .background(post.isFollowingAuthor ? Color.white.opacity(0.2) : HarvestTheme.bone, in: Capsule())
                }.buttonStyle(.plain).accessibilityLabel("\(post.isFollowingAuthor ? "Following" : "Follow") @\(post.authorHandle)")
                .accessibilityHint("Double tap to \(post.isFollowingAuthor ? "unfollow" : "follow")")
            }
            if !details.isEmpty {
                VStack(alignment: .leading, spacing: HarvestTheme.S.xs) {
                    if let city = post.city, !city.isEmpty {
                        Label(city, systemImage: "mappin.and.ellipse").typeStyle(HarvestTheme.T.bodySm)
                            .foregroundStyle(HarvestTheme.ash)
                    }
                    if !post.caption.isEmpty {
                        Text(post.caption).typeStyle(HarvestTheme.T.bodyMd).foregroundStyle(HarvestTheme.bone).lineLimit(4)
                    }
                    if !post.tags.isEmpty {
                        Text(post.tags.map { $0.hasPrefix("#") ? $0 : "#\($0)" }.joined(separator: " "))
                            .typeStyle(HarvestTheme.T.bodySm).foregroundStyle(HarvestTokens.Palette.tealEnd.swiftUI).lineLimit(2)
                    }
                }.accessibilityElement(children: .ignore).accessibilityLabel(details)
            }
            AdaptiveStack(spacing: HarvestTheme.S.sm) {
                if let cost = post.formattedCost {
                    HarvestPill(text: cost, fg: HarvestTheme.ink, bg: HarvestTheme.bone).accessibilityLabel("Meal cost \(cost)")
                }
                if let recipe = post.recipe {
                    Button { onAction(.openRecipe) } label: {
                        Label("Recipe: \(recipe.title)", systemImage: "fork.knife").typeStyle(HarvestTheme.T.eyebrowSm)
                            .foregroundStyle(HarvestTheme.bone).padding(.horizontal, HarvestTheme.S.md).accessibleTouchTarget()
                            .background(Color.white.opacity(0.2), in: Capsule())
                    }.buttonStyle(.plain).accessibilityLabel("Open recipe: \(recipe.title)")
                    .accessibilityHint("Shows ingredients, nutrition, and cooking steps")
                }
            }
            if !post.flexChips.isEmpty { FlexChipRow(chips: post.flexChips, bg: HarvestTheme.tealLink.opacity(0.85)) }
        }
    }
    private var actionRail: some View {
        VStack(spacing: HarvestTheme.S.lg) {
            railBtn(post.isLiked ? "heart.fill" : "heart",
                    tint: post.isLiked ? HarvestTokens.Palette.red.swiftUI : HarvestTheme.bone,
                    "\(post.likesCount)", "\(post.isLiked ? "Liked" : "Like"), \(post.likesCount)",
                    selected: post.isLiked, "Double tap to \(post.isLiked ? "unlike" : "like") this post", .like)
            railBtn("bubble.right.fill", "\(post.commentsCount)", "Comments, \(post.commentsCount)",
                    "Opens comments for this post", .comment)
            railBtn(post.isSaved ? "bookmark.fill" : "bookmark",
                    tint: post.isSaved ? HarvestTokens.Palette.yellow.swiftUI : HarvestTheme.bone,
                    "\(post.savesCount)", "\(post.isSaved ? "Saved recipe" : "Save recipe"), \(post.savesCount)",
                    selected: post.isSaved, "Saves this recipe to your collection", .save)
            railBtn("paperplane.fill", "DM", "Share to direct message", "Sends this post to another member", .shareDM)
            Menu {
                Button(post.isFollowingAuthor ? "Unfollow @\(post.authorHandle)" : "Follow @\(post.authorHandle)",
                       systemImage: "person.badge.plus") { onAction(.follow) }
                Button("Report post", systemImage: "exclamationmark.bubble", role: .destructive) { onAction(.report) }
                Button("Block @\(post.authorHandle)", systemImage: "hand.raised", role: .destructive) { onAction(.block) }
            } label: {
                Image(systemName: "ellipsis.circle.fill").font(.title3).foregroundStyle(HarvestTheme.bone).accessibleTouchTarget()
            }.accessibilityLabel("Post options").accessibilityHint("Opens follow, report, and block actions")
        }
    }
    private func railBtn(_ icon: String, tint: Color = HarvestTheme.bone, _ text: String, _ label: String,
                         selected: Bool = false, _ hint: String, _ action: FeedPostAction) -> some View {
        Button { onAction(action) } label: {
            VStack(spacing: 2) {
                Image(systemName: icon).font(.title3).foregroundStyle(tint).accessibilityHidden(true)
                Text(text).typeStyle(HarvestTheme.T.eyebrowSm).foregroundStyle(HarvestTheme.bone).monospacedDigit()
            }.accessibleTouchTarget()
        }.buttonStyle(.plain).accessibilityLabel(label).accessibilityHint(hint)
        .accessibilityAddTraits(selected ? [.isButton, .isSelected] : [.isButton])
    }
}

private struct SocialCommentsSheet: View {
    private struct StateData {
        var comments: [SocialComment] = []; var draft = ""
        var isLoading = false; var isSending = false; var error: String?
    }
    @Bindable var model: CompanionModel; let post: SocialPost; let onCommentCountDelta: (Int) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var st = StateData()
    var body: some View {
        VStack(spacing: 0) {
            if let err = st.error { StatusBanner(err, tone: .error).padding(HarvestTheme.S.md) }
            List {
                if st.isLoading && st.comments.isEmpty { ProgressView() }
                else if st.comments.isEmpty {
                    Text("No comments yet. Start the conversation.").foregroundStyle(HarvestTheme.textMuted)
                } else {
                    ForEach(st.comments) { c in
                        VStack(alignment: .leading, spacing: HarvestTheme.S.xs) {
                            HStack(spacing: HarvestTheme.S.xs) {
                                Text("@\(c.authorHandle)").typeStyle(HarvestTheme.T.labelMd).foregroundStyle(HarvestTheme.ink)
                                if let tribe = c.tribe { JadasTribeBadge(tribe) }
                            }
                            Text(c.body).typeStyle(HarvestTheme.T.bodyMd).foregroundStyle(HarvestTheme.textSecondary)
                        }.padding(.vertical, HarvestTheme.S.xs).accessibilityElement(children: .combine)
                    }
                }
            }
            AdaptiveStack(horizontalAlignment: .trailing, verticalAlignment: .center, spacing: HarvestTheme.S.sm) {
                TextField("Add a comment…", text: $st.draft, axis: .vertical).lineLimit(1...3)
                    .harvestField().accessibilityLabel("Add a comment")
                Button("Post") { Task { await sendComment() } }.buttonStyle(PillButtonStyle())
                    .disabled(st.isSending || st.draft.trimmed.isEmpty)
            }.padding(HarvestTheme.S.md).background(HarvestTheme.ground)
        }.harvestNav("Comments").harvestCloseToolbar("Close", dismiss: dismiss).task { await loadComments() }
    }
    private func loadComments() async {
        st.isLoading = true; defer { st.isLoading = false }
        do { st.comments = try await model.apiClient().fetchSocialComments(postId: post.id) }
        catch { st.error = model.formatAPIError(error, subject: "Community", fallback: "Couldn't load comments. Try again.") }
    }
    private func sendComment() async {
        let text = st.draft.trimmed; guard !text.isEmpty else { return }
        st.isSending = true; st.error = nil; defer { st.isSending = false }
        do {
            st.comments.append(try await model.apiClient().createSocialComment(postId: post.id, body: text))
            st.draft = ""; onCommentCountDelta(1)
        } catch { st.error = model.formatAPIError(error, subject: "Community", fallback: "Couldn't post your comment. Try again.") }
    }
}

private struct RecipeDetailSheet: View {
    let post: SocialPost
    let recipe: SocialRecipeSummary
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        List {
            Section(recipe.title) {
                if let v = recipe.kcal { LabeledContent("Calories", value: "\(Int(v.rounded())) kcal") }
                if let v = recipe.proteinG { LabeledContent("Protein", value: "\(Int(v.rounded())) g") }
                if let v = recipe.carbsG { LabeledContent("Carbs", value: "\(Int(v.rounded())) g") }
                if let v = recipe.fatG { LabeledContent("Fat", value: "\(Int(v.rounded())) g") }
                if recipe.servings > 1 { Text("For one of \(recipe.servings) servings") }
            }
            if !recipe.ingredients.isEmpty { Section(recipe.servings > 1 ? "Ingredients for \(recipe.servings) servings" : "Ingredients") {
                ForEach(Array(recipe.ingredients.enumerated()), id: \.offset) { _, ing in
                    Text("• \(ing.name)" + (ing.grams.map { " (\(Int($0.rounded())) g)" } ?? ""))
                }
            } }
            if !recipe.steps.isEmpty {
                Section("Steps") { ForEach(Array(recipe.steps.enumerated()), id: \.offset) { i, s in Text("\(i + 1). \(s)") } }
            }
            if let credit = recipe.credit { Section("Recipe from") { Text(credit.name) } }
        }.harvestNav("@\(post.authorHandle)'s Recipe").harvestCloseToolbar("Done", dismiss: dismiss)
    }
}

public enum SocialFeedMutationHelper: Sendable {
    public struct LikeSnapshot: Sendable, Hashable { public let wasLiked: Bool; public let previousLikesCount: Int }
    public struct SaveSnapshot: Sendable, Hashable { public let wasSaved: Bool; public let previousSavesCount: Int }
    public enum SaveBeginResult: Sendable, Hashable { case missing, alreadySaved, noRecipe, started(SaveSnapshot) }
    private static func mutate(_ posts: inout [SocialPost], _ id: String, _ fn: (inout SocialPost) -> Void) {
        if let i = posts.firstIndex(where: { $0.id == id }) { fn(&posts[i]) }
    }
    public static func beginLikeToggle(posts: inout [SocialPost], postID: String) -> LikeSnapshot? {
        guard let i = posts.firstIndex(where: { $0.id == postID }) else { return nil }
        let s = LikeSnapshot(wasLiked: posts[i].isLiked, previousLikesCount: posts[i].likesCount)
        posts[i].isLiked.toggle(); posts[i].likesCount = max(0, s.previousLikesCount + (s.wasLiked ? -1 : 1)); return s
    }
    public static func finishLikeToggle(posts: inout [SocialPost], postID: String, serverIsLiked: Bool?) {
        if let v = serverIsLiked { mutate(&posts, postID) { $0.isLiked = v } }
    }
    public static func rollbackLikeToggle(posts: inout [SocialPost], postID: String, snapshot: LikeSnapshot) {
        mutate(&posts, postID) { $0.isLiked = snapshot.wasLiked; $0.likesCount = snapshot.previousLikesCount }
    }
    public static func beginSaveRecipe(posts: inout [SocialPost], postID: String) -> SaveBeginResult {
        guard let i = posts.firstIndex(where: { $0.id == postID }) else { return .missing }
        if posts[i].isSaved { return .alreadySaved }; if posts[i].recipe == nil { return .noRecipe }
        let s = SaveSnapshot(wasSaved: false, previousSavesCount: posts[i].savesCount)
        posts[i].isSaved = true; posts[i].savesCount += 1; return .started(s)
    }
    public static func finishSaveRecipe(posts: inout [SocialPost], postID: String, serverIsSaved: Bool?) {
        if let v = serverIsSaved { mutate(&posts, postID) { $0.isSaved = v } }
    }
    public static func rollbackSaveRecipe(posts: inout [SocialPost], postID: String, snapshot: SaveSnapshot) {
        mutate(&posts, postID) { $0.isSaved = snapshot.wasSaved; $0.savesCount = snapshot.previousSavesCount }
    }
    public static func applyFollowState(posts: inout [SocialPost], authorID: String, isFollowing: Bool) {
        for i in posts.indices where posts[i].authorId == authorID { posts[i].isFollowingAuthor = isFollowing }
    }
}
