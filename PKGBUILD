# Maintainer: Roy Chuang <roychuang27@users.noreply.github.com>
# Build from this repository checkout: makepkg -si
pkgname=vscode-helix-modal
pkgver=0.1.0
pkgrel=1
pkgdesc='Pure-JS Helix modal editing extension for VS Code and Antigravity IDE'
arch=(any)
url='https://github.com/roychuang27/vscode-helix-modal'
license=('MIT')
depends=('code')
makedepends=('bash' 'nodejs')
source=()
sha256sums=()

build() {
    cd "$startdir"
    ./build.sh --prefix "$srcdir/pkgroot/usr"
}

package() {
    install -Dm644 "$startdir/LICENSE" "$pkgdir/usr/share/licenses/$pkgname/LICENSE"
    if [ -d "$srcdir/pkgroot/usr" ]; then
        cp -a "$srcdir/pkgroot/usr/." "$pkgdir/usr/"
    fi
}
