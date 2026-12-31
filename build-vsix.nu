#!/usr/bin/env nu

# Package the pure-JS Helix Modal VS Code / Antigravity IDE extension into a .vsix archive.

let root = ($env.CURRENT_FILE | path dirname)
let pkg = (open ($root | path join "package.json"))
let name = $pkg.name
let publisher = $pkg.publisher
let version = $pkg.version
let display_name = $pkg.displayName
let description = $pkg.description
let out_vsix = ($root | path join $"($name)-($version).vsix")

let content_types = '<?xml version="1.0" encoding="utf-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension=".json" ContentType="application/json"/>
  <Default Extension=".js" ContentType="application/javascript"/>
  <Default Extension=".md" ContentType="text/markdown"/>
  <Default Extension=".vsixmanifest" ContentType="text/xml"/>
</Types>
'

let manifest = $'<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011" xmlns:d="http://schemas.microsoft.com/developer/vsx-schema-design/2011">
  <Metadata>
    <Identity Language="en-US" Id="($name)" Version="($version)" Publisher="($publisher)" />
    <DisplayName>($display_name)</DisplayName>
    <Description xml:space="preserve">($description)</Description>
    <Tags>helix,modal,vim,keybindings</Tags>
    <Categories>Keymaps,Other</Categories>
    <GalleryFlags>Public</GalleryFlags>
    <Properties>
      <Property Id="Microsoft.VisualStudio.Code.Engine" Value="($pkg.engines.vscode)" />
      <Property Id="Microsoft.VisualStudio.Code.ExtensionDependencies" Value="" />
      <Property Id="Microsoft.VisualStudio.Code.ExtensionPack" Value="" />
      <Property Id="Microsoft.VisualStudio.Code.ExtensionKind" Value="ui,workspace" />
    </Properties>
  </Metadata>
  <Installation>
    <InstallationTarget Id="Microsoft.VisualStudio.Code"/>
  </Installation>
  <Dependencies/>
  <Assets>
    <Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true" />
    <Asset Type="Microsoft.VisualStudio.Services.Content.Details" Path="extension/README.md" Addressable="true" />
  </Assets>
</PackageManifest>
'

let stage = (mktemp -d)
mkdir ($stage | path join "extension/src")
$content_types | save -f ($stage | path join "[Content_Types].xml")
$manifest | save -f ($stage | path join "extension.vsixmanifest")
cp ($root | path join "package.json") ($stage | path join "extension/package.json")
cp ($root | path join "README.md") ($stage | path join "extension/README.md")
cp ($root | path join "src/extension.js") ($stage | path join "extension/src/extension.js")
cp ($root | path join "src/selection.js") ($stage | path join "extension/src/selection.js")
cp ($root | path join "src/engine.js") ($stage | path join "extension/src/engine.js")
cp ($root | path join "src/motions.js") ($stage | path join "extension/src/motions.js")
cp ($root | path join "src/textobjects.js") ($stage | path join "extension/src/textobjects.js")
cp ($root | path join "src/keymaps.js") ($stage | path join "extension/src/keymaps.js")

if ($out_vsix | path exists) {
    rm $out_vsix
}

do {
    cd $stage
    ^zip -r -q $out_vsix "[Content_Types].xml" "extension.vsixmanifest" "extension"
}

rm -rf $stage
print $"Built: ($out_vsix)"
