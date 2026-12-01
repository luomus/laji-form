import * as React from "react";
import * as PropTypes from "prop-types";
import update from "immutability-helper";
import getContext from "../../Context";
import DropZone from "react-dropzone";
import { DeleteButton, Button } from "../components";
import LajiForm from "../LajiForm";
import { getUiOptions, isObject, updateSafelyWithJSONPointer, parseJSONPointer, JSONPointerToId, updateFormDataWithJSONPointer, idSchemaIdToJSONPointer, getReactComponentName, isDefaultData, parseSchemaFromFormDataPointer, classNames, isNullOrUndefined } from "../../utils";
import Spinner from "react-spinner";
import exif from "exifreader";
import { validateLatLng, wgs84Validator } from "@luomus/laji-map/lib/utils";
import moment from "moment";
import { FieldProps, JSONSchemaArray, JSONSchemaObject } from "../../types";
import ApiClient, { LajiApiError } from "../../ApiClient";
import ReactContext from "../../ReactContext";
import { getTemplate } from "@rjsf/utils";

let mediaUuid = 0;

interface ProcessedFile {
	dataURL: string;
	name: string;
	size: number,
	type: File["type"]
}

interface ImageArrayFieldState extends MediaArrayState {
	modalMediaSrc: string;
}

interface MediaMetadataSchema {
	capturerVerbatim?: string[],
	intellectualOwner?: string,
	intellectualRights?: string
}

interface ProcessedExifData {
	formData?: any;
	defaultMediaMetadata?: any;
}

@MediaArrayField
export default class ImageArrayField extends React.Component<FieldProps<any, JSONSchemaArray<JSONSchemaObject>>, ImageArrayFieldState> {
	ALLOWED_FILE_TYPES = ["image/jpeg", "image/png", "image/bmp", "image/tiff", "image/gif"];
	ACCEPT_FILE_TYPES = ["image/*"];
	MAX_FILE_SIZE = 20 * 1024 * 1024;
	KEY = "IMAGE";
	ENDPOINT = "images";
	GLYPH = "camera";
	TRANSLATION_TAKE_NEW = "TakeNewPhoto";
	TRANSLATION_SELECT_FILE = "SelectPhoto";
	TRANSLATION_NO_MEDIA = "NoPhoto";
	CONTAINER_CLASS = "images-container";
	METADATA_FORM_ID = "JX.111712";

	renderMedia = (id: string) => <Thumbnail id={id} apiClient={this.props.formContext.apiClient} />;
	renderLoadingMedia = (id: string) => <Thumbnail dataURL={id} loading={true} apiClient={this.props.formContext.apiClient} />;
	onMediaClick = (i: number) => (this as any).openModalFor(i);
	renderModalMedia = () => <img src={this.state.modalMediaSrc} />;

	formatValue(value: string[], options: any, props: FieldProps) {
		const {translations} = props.formContext;
		return value && value.length
			? `${value.length} ${translations.HowManyPhotos}`
			: null;
	}
}

export interface MediaArrayState {
	tmpMedias: number[];
	addModal?: any;
	dragging?: boolean
	metadataModalOpen?: number | false;
	modalIdx?: number;
	modalMediaSrc?: string;
	modalMetadata?: any;
	metadataSaveError?: string;
	metadataForm?: any;
	alert?: boolean;
	alertMsg?: string;
}

type Constructor<LFC> = new(...args: any[]) => LFC;
export function MediaArrayField<LFC extends Constructor<React.Component<FieldProps<any, JSONSchemaArray<JSONSchemaObject>>, MediaArrayState>>>(ComposedComponent: LFC) {

	class MediaArrayField extends ComposedComponent {
		ALLOWED_FILE_TYPES: string[];
		ACCEPT_FILE_TYPES: string[];
		MAX_FILE_SIZE: number;
		KEY: string;
		ENDPOINT: string;
		GLYPH: string;
		TRANSLATION_TAKE_NEW: string;
		TRANSLATION_SELECT_FILE: string;
		TRANSLATION_NO_MEDIA: string;
		CONTAINER_CLASS: string;
		METADATA_FORM_ID: string;

		static contextType = ReactContext;

		static propTypes = {
			uiSchema: PropTypes.shape({
				"ui:options": PropTypes.shape({
					titleClassName: PropTypes.string,
					addModal: PropTypes.oneOfType([
						PropTypes.bool,
						PropTypes.shape({
							labels: PropTypes.shape({
								cancel: PropTypes.string
							})
						})
					]),
					autoOpenAddModal: PropTypes.bool,
					autoOpenMetadataModal: PropTypes.bool,
					sideEffects: PropTypes.object,
					exifParsers: PropTypes.arrayOf(PropTypes.object),
					metadataFormId: PropTypes.string,
					hideDeleteButton: PropTypes.bool,
					deleteConfirmPlacement: PropTypes.string
				})
			}),
			schema: PropTypes.shape({
				type: PropTypes.oneOf(["array"]),
				items: PropTypes.shape({
					type: PropTypes.oneOf(["string"]).isRequired
				}).isRequired
			}).isRequired,
			formData: PropTypes.array
		};

		static displayName = getReactComponentName(ComposedComponent);

		deprecatedOptions = {
			imageAddModal: "addModal",
			autoOpenImageAddModal: "autoOpenAddModal"
		};

		apiClient: ApiClient;
		_context: any;
		mounted: boolean;
		fetching: any;

		addMediaContainerRef = React.createRef<HTMLInputElement>();
		metadataFormRef = React.createRef<LajiForm>();

		constructor(...args: any[]) {
			super(...args);
			const [props] = args;
			
			["ALLOWED_FILE_TYPES",
				"MAX_FILE_SIZE",
				"KEY",
				"ENDPOINT",
				"GLYPH",
				"renderMedia",
				"renderLoadingMedia",
				"onMediaClick",
				"formatValue",
				"TRANSLATION_TAKE_NEW",
				"TRANSLATION_SELECT_FILE",
				"TRANSLATION_NO_MEDIA",
				"CONTAINER_CLASS"
			].forEach(prop => {
				if ((this as any)[prop] === undefined) {
					throw new Error(`${getReactComponentName(ComposedComponent)} doesn't implement MediaArrayField ${prop}`);
				}
			});
			const options = this.getOptions(props.uiSchema);
			Object.keys(this.deprecatedOptions).forEach(deprecated => {
				if (options[deprecated] !== undefined) {
					console.warn(`laji-form warning: ${getReactComponentName(ComposedComponent)} ui:option '${deprecated}' is deprecated. Use '${(this.deprecatedOptions as any)[deprecated]}' instead!`);
				}
			});
			this.apiClient = props.formContext.apiClient;
			this._context = getContext(`${this.KEY}_ARRAY_FIELD`);
			if (!this._context.metadatas) this._context.metadatas = {};
			if (!this._context.tmpMedias) this._context.tmpMedias = {};
			this.state = {tmpMedias: Object.keys(this._context.tmpMedias[this.getContainerId()] || {}).map(i => +i)};
			const {autoOpenAddModal} = options;
			const useAddModal = this.useAddModal();
			if (useAddModal
				&& autoOpenAddModal
				&& (props.formData || []).length === 0
				&& !props.formContext.uiSchemaContext.isEdit
			) {
				(this.state as any).addModal = useAddModal;  
			}
		}

		getOptions = (uiSchema: any) => {
			let options = getUiOptions(uiSchema);
			Object.keys(this.deprecatedOptions).forEach(deprecated => {
				if (options[deprecated] !== undefined) {
					options = {
						...options,
						[(this.deprecatedOptions as any)[deprecated]]: options[deprecated]
					};
				}
			});
			return options;
		};

		componentDidMount() {
			this.mounted = true;
		}

		componentWillUnmount() {
			this.mounted = false;
		}

		onDragEnter = () => {this.setState({dragging: true});};

		onDragLeave = () => {this.setState({dragging: false});};

		onDrop = (files: File[]) => {
			this.state.dragging && this.setState({dragging: false});
			this.onFileFormChange(files);
		};

		defaultOnClick = () => {
			const useAddModal = this.useAddModal();
			this.setState({ addModal: useAddModal });
		};

		useAddModal = () => {
			const { addModal } = getUiOptions(this.props.uiSchema);
			return this.props.formContext.mediaAddModal ?? addModal;
		};

		render() {
			const {schema, uiSchema, idSchema, name, formContext, readonly, disabled} = this.props;
			const {translations} = formContext;
			const {Label} = formContext;

			const {description, renderTitleAsLabel} = getUiOptions(uiSchema);
			const useAddModal = this.useAddModal();
			const title = (schema.title === undefined) ? name : schema.title;
			const TitleFieldTemplate = renderTitleAsLabel ? Label : getTemplate("TitleFieldTemplate", this.props.registry, getUiOptions(this.props.uiSchema));

			const {OverlayTrigger, Tooltip, Glyphicon} = this.context.theme;

			const tooltip = (
				<Tooltip id={`${this.props.idSchema.$id}-drop-zone-tooltip`}>
					<span>{translations.DropOrSelectFiles}. </span>
					<span>
						{translations[this.getAllowedMediaFormatsTranslationKey()]} {this.getAllowedMediaFormatsAsString()} {translations.and} {translations.allowedFileSize} {this.getMaxFileSizeAsString()}.
					</span>
				</Tooltip>
			);

			const {dragging} = this.state;

			const {Row, Col} = this.context.theme;
			const {DescriptionFieldTemplate} = this.props.registry.templates;

			const mediaCount = (this.props.formData || []).length + (this.state.tmpMedias || []).length;
			const showAdd = isNullOrUndefined(this.props.schema.maxItems) || mediaCount < (this.props.schema.maxItems as number);

			return (
				<Row>
					<Col xs={12}>
						<TitleFieldTemplate title={title} label={title} schema={schema} uiSchema={uiSchema} id={idSchema.$id} registry={this.props.registry} />
						{description !== undefined ? <DescriptionFieldTemplate description={description} schema={schema} id={idSchema.$id} registry={this.props.registry} /> : null}
						<div className={`laji-form-medias ${this.CONTAINER_CLASS}`}>
							{this.renderMedias()}
							{this.renderLoadingMedias()}
							{showAdd && <OverlayTrigger overlay={tooltip}>
								<DropZone accept={this.ACCEPT_FILE_TYPES}
									onDragEnter={this.onDragEnter}
									onDragLeave={this.onDragLeave}
									onDrop={this.onDrop}
									disabled={readonly || disabled}
									noKeyboard={true}
								>
									{({getRootProps, getInputProps}) => {
										const {onClick: _onClick, ...rootProps} = getRootProps();
										const onClick = useAddModal ? this.defaultOnClick : _onClick;
										return (
											<div className={classNames("laji-form-drop-zone", dragging && "dragging", (readonly || disabled) && " disabled")}
												onClick={onClick}
												role="button"
												tabIndex={0}
												{...rootProps}
												onKeyDown={this.onKeyDown}
												ref={this.addMediaContainerRef} >
												<input {...getInputProps()} />
												<Glyphicon glyph={this.GLYPH} />
											</div>
										);
									}}
								</DropZone>
							</OverlayTrigger>}
							{this.renderMetadataModal()}
							{this.renderMediaAddModal()}
						</div>
					</Col>
				</Row>
			);
		}

		onKeyDown = this.props.formContext.utils.keyboardClick(() => {
			const input = this.addMediaContainerRef.current?.querySelector("input");
			this.useAddModal() ? this.defaultOnClick() : input?.click();
		});

		renderMedias = () => {
			const {disabled, readonly} = this.props;
			const {hideDeleteButton = false, deleteConfirmPlacement = "top"} = getUiOptions(this.props.uiSchema);
			return (this.props.formData || []).map((item: any, i : number) => (
				<div key={i} className="media-container">
					<div className="media-container-link" onClick={(this as any).onMediaClick(i)}>{(this as any).renderMedia(item, i)}</div>
					{ !hideDeleteButton && <DeleteButton corner={true}
						confirm={true}
						confirmPlacement={deleteConfirmPlacement}
						translations={this.props.formContext.translations}
						onClick={this.onMediaRmClick(i)}
						disabled={disabled || readonly}
						id={`${this.props.idSchema.$id}_${i}`} />
					}
				</div>
			));
		};

		renderLoadingMedias = () => {
			const containerId = this.getContainerId();
			return (this.state.tmpMedias || []).map((item: any, i: any) => {
				const medias = this._context.tmpMedias[containerId];
				if (!medias || !medias[item]) return null;
				return (
					<div key={i} className="media-container">
						<div className="media-container-link">{(this as any).renderLoadingMedia(medias[item])}</div>
					</div>
				);
			});
		};

		openModalFor = (i: number) => () => {
			const item = this.props.formData[i];
			this.setState({metadataModalOpen: i});
			this.fetching = item;
			this.apiClient.get(`/${this.ENDPOINT}/{id}` as any, { path: { id: item } }).then((response: any) => {
				if (response.id !== this.fetching) return;
				this._context.metadatas[item] = response;
				this.setState({modalIdx: i, modalMediaSrc: response.fullURL, modalMetadata: this._context.metadatas[item]});
			});
		};

		onMediaRmClick = (i: number) => () => {
			const id = this.props.formData[i];
			this.props.onChange(update(this.props.formData, {$splice: [[i, 1]]}));
			try {
				this.apiClient.delete(`/${this.ENDPOINT}/{id}` as any, { path: { id } });
			} catch (e) {
			}
		};

		hideMetadataModal = () => this.setState({metadataModalOpen: false, metadataSaveError: undefined});

		onMetadataFormChange = (formData: any) => this.setState({modalMetadata: formData, metadataSaveError: undefined});

		onMetadataFormSubmitClick = () => this.metadataFormRef.current?.submit();

		renderMetadataModal = () => {
			const {metadataModalOpen, modalIdx, modalMetadata, metadataSaveError} = this.state;
			const {lang, translations} = this.props.registry.formContext;

			const metadataForm = this.state.metadataForm || {};

			if (typeof metadataModalOpen === "number" && !this.state.metadataForm) {
				const {metadataFormId = this.METADATA_FORM_ID} = getUiOptions(this.props.uiSchema);
				this.apiClient.get("/forms/{id}", { path: { id: metadataFormId }, query: { format: "schema" } })
					.then(metadataForm => {
						if (this.mounted) {
							this.setState({metadataForm});
						}
					});
			}

			const {Previous, Next} = this.props.formContext.translations;

			const isOpen = modalIdx === metadataModalOpen && modalMetadata && metadataForm.schema;
			const { creator } = this.props.formContext.uiSchemaContext;

			const uiSchema = isOpen ? {
				...metadataForm.uiSchema,
				"ui:shortcuts": {...(metadataForm.uiSchema["ui:shorcuts"] || {}), ...this.props.formContext.services.keyHandler.shortcuts},
				"ui:disabled": this.props.disabled || !creator,
				"ui:readonly": this.props.readonly || !creator,
			} : undefined;

			const {metadataModal = true} = getUiOptions(this.props.uiSchema);

			const {Modal, Alert, Pager} = this.context.theme;

			return typeof metadataModalOpen === "number" ?
				<Modal dialogClassName="laji-form media-modal" show={true}
					onHide={this.hideMetadataModal}>
					<Modal.Header closeButton={true}>
						<br />
						<Pager>
							<Pager.Item previous onClick={this.openModalFor(metadataModalOpen - 1)} disabled={metadataModalOpen <= 0}>&larr; {Previous}</Pager.Item>
							<Pager.Item next onClick={this.openModalFor(metadataModalOpen + 1)} disabled={metadataModalOpen >= this.props.formData.length - 1}>{Next} &rarr;</Pager.Item>
						</Pager>
					</Modal.Header>
					<Modal.Body>
						<div className={`laji-form${metadataModal ? " media-modal-content" : ""}`}>
							{isOpen
								? <React.Fragment>
									{(this as any).renderModalMedia(modalIdx)}
									{metadataModal && <LajiForm
										{...metadataForm}
										ref={this.metadataFormRef}
										uiSchema={uiSchema}
										formData={modalMetadata}
										onChange={this.onMetadataFormChange}
										onSubmit={this.onMediaMetadataUpdate}
										lang={lang}
										apiClient={this.props.formContext.apiClient.apiClient}
										uiSchemaContext={this.props.formContext.uiSchemaContext}
										showShortcutButton={false}>
										<React.Fragment>
											{(metadataSaveError !== undefined) ? (
												<Alert variant="danger">
													{metadataSaveError}
												</Alert>
											) : null}
											<Button id="submit" onClick={this.onMetadataFormSubmitClick} disabled={this.props.readonly || this.props.disabled}>
												{translations.Save}
											</Button>
										</React.Fragment>
									</LajiForm>}
								</React.Fragment>
								: <Spinner />}
						</div>
					</Modal.Body>
				</Modal> : null;
		};

		onHideMediaAddModal = () => this.setState({addModal: undefined}, () => {
			this.parseExif([]);
		});

		renderMediaAddModal = () => {
			const {disabled, readonly} = this.props;
			const {addModal} = this.state;
			const {labels: {cancel} = {cancel: undefined}} = (isObject(addModal) ? addModal : {} as any);
			const {translations} = this.props.formContext;

			if (!addModal) return null;

			const {Modal} = this.context.theme;
			const { autoOpenAddModal } = this.getOptions(this.props.uiSchema);
		
			return (
				<Modal dialogClassName="laji-form media-add-modal" show={true} onHide={this.onHideMediaAddModal}>
					<Modal.Header closeButton={true}>
					</Modal.Header>
					<Modal.Body>
						{[
							["environment",
								this.TRANSLATION_TAKE_NEW
							],
							[
								undefined,
								this.TRANSLATION_SELECT_FILE
							]
						].map(([captureMethod, label]) =>
							<DropZone key={captureMethod || ""}
								accept={this.ACCEPT_FILE_TYPES}
								onDrop={this.onDrop}
								disabled={readonly || disabled}
							>
								{({getRootProps, getInputProps}) => {
									return (
										<div className="btn-block" {...getRootProps()}>
											<input {...getInputProps()} capture={captureMethod}>
											</input>
											<Button block disabled={readonly || disabled}>{label ? translations[label] : undefined}</Button>
										</div>
									);
								}}
							</DropZone>
						)}
						{ autoOpenAddModal && <Button className="cancel" block onClick={this.onHideMediaAddModal}>{cancel || translations[this.TRANSLATION_NO_MEDIA]}</Button> }
					</Modal.Body>
				</Modal>
			);
		};

		onAlertOk = () => {
			this.setState({alert: false, alertMsg: undefined});
		};

		parseExif = (files: File[]): Promise<ProcessedExifData> => {
			const readDateFromFile = (file: File) => {
				if (file.lastModified) {
					const momentDate = moment(file.lastModified);
					if (momentDate.isValid()) {
						const date = momentDate.format("YYYY-MM-DDTHH:mm");
						if (date) {
							found.date = date;
						}
					}
				}
			};

			const {exifParsers = []} = getUiOptions(this.props.uiSchema);
			if (!exifParsers) return Promise.resolve({});

			const found = exifParsers.reduce((found: any, {parse} : {parse: string}) => {
				found[parse] = false;
				return found;
			}, {});
			return files.reduce((promise, file) => {
				if (Object.keys(found).every(k => found[k])) {
					return promise;
				}
				return promise.then(found =>
					new Promise(resolve => {
						exif.load(file).then(tags => {
							if ("geometry" in found) try {
								const coordinates = ["GPSLongitude", "GPSLatitude"].map(tag => {
									const coord = tags[tag]?.description;
									return coord;
								});
								const rawDatum = tags["GPSMapDatum"]?.description;
								const datum = typeof rawDatum === "string"
									? rawDatum.trim().toUpperCase()
									: undefined;
								if ((!datum || datum === "WGS-84" || datum === "WGS84") && validateLatLng(coordinates, wgs84Validator)) {
									found.geometry = {
										type: "Point",
										coordinates
									};
								}
							} catch (e) {
								console.info("Reading GPS from EXIF failed", e);
							}

							if ("date" in found) {
								try {
									const rawDate = tags["DateTimeOriginal"]?.description;
									const momentDate = moment(rawDate, "YYYY:MM:DD HH:mm:ss");
									if (momentDate.isValid()) {
										found.date = momentDate.format("YYYY-MM-DDTHH:mm");
									} else {
										readDateFromFile(file);
									}
								} catch (e) {
									console.info("Reading date from EXIF failed, trying to read from file", e);
									readDateFromFile(file);
								}
							} else {
								readDateFromFile(file);
							}
							resolve(found);
						}).catch(e => {
							console.info("Reading EXIF data failed", e);
							readDateFromFile(file);
							resolve(found);
						});
					})
				);
			}, Promise.resolve(found)).then((found) => {
				let {registry} = this.props;
				const lajiFormInstance = this.props.formContext.services.rootInstance;
				const schema = lajiFormInstance.getSchema();
				let formData = lajiFormInstance.getFormData();
				let defaultMediaMetadata: any = {};

				exifParsers.filter((f: any) => f.type === "event" || found[f.parse]).forEach(({field, parse, type, eventName}: any) => {
					if (type === "mutate") {
						formData = updateFormDataWithJSONPointer({formData, schema, registry}, found[parse], field);
					}
					if (type === "mutateMetadata") {
						defaultMediaMetadata = updateSafelyWithJSONPointer(defaultMediaMetadata, found[parse], field);
					}
					if (type === "event") {
						this.props.formContext.services.customEvents.send(`root_${JSONPointerToId(field)}`, eventName, found[parse], undefined, {bubble: false});
					}
				});

				return { formData, defaultMediaMetadata };
			});
		};

		sideEffects = (formData: any) => {
			const lajiFormInstance = this.props.formContext.services.rootInstance;
			const schema = lajiFormInstance.getSchema();
			const lajiFormFormData = lajiFormInstance.getFormData();
			const {sideEffects} = getUiOptions(this.props.uiSchema);
			if (sideEffects) {
				const thisPath = idSchemaIdToJSONPointer(this.props.idSchema.$id);
				const containerPath = thisPath.replace(/^(\/.*)\/.*$/, "$1");
				const parseRelativePaths = (path: string, containerPath: string) => {
					while ((path.match(/\/\.\./g) || []).length > 1) {
						containerPath = containerPath.replace(/^(\/.*)\/.*$/, "$1");
						path = path.replace(/^(.*)\/\.\.(.*)/, "$1$2");
					}
					return path.replace(/^(.*)\/\.\.(.*)/, `$1${containerPath}$2`);
				};
				formData = Object.keys(sideEffects).reduce((formData, field) => {
					const jsonPointer =  parseRelativePaths(field, containerPath);
					return !isDefaultData(parseJSONPointer(formData, jsonPointer), parseSchemaFromFormDataPointer(schema, jsonPointer))
						? formData
						: updateFormDataWithJSONPointer({schema, registry: this.props.registry, formData},
							sideEffects[field],
							parseRelativePaths(field, containerPath)
						);
				}, formData);
			}
			if (formData !== lajiFormFormData) {
				lajiFormInstance.onChange(formData);
			}
		};

		onFileFormChange = (files: File[]) => {
			if (this.state.addModal) {
				this.setState({addModal: undefined});
			}

			const exifDataPromise = this.parseExif(files);
			exifDataPromise.then(data => {
				if (data.formData) {
					this.sideEffects(data.formData);
				}
			});

			const id = this.getContainerId();
			const lajiFormInstance = this.props.formContext.services.rootInstance;

			const saveAndOnChange = () => this.saveMedias(files, exifDataPromise).then(mediaIds => {
				if (!lajiFormInstance.isMounted() || !mediaIds) {
					return;
				}

				let pointer = this.props.formContext.services.ids.getJSONPointerFromLajiFormIdAndFormDataAndIdSchemaId(this.props.idSchema.$id, id);
				if (!this.mounted && !pointer) {
					return;
				}
				const newFormData = [
					...(this.mounted
						? this.props.formData || []
						: parseJSONPointer(lajiFormInstance.getFormData(), pointer) || []
					),
					...mediaIds
				];

				if (!lajiFormInstance.isMounted()) return;

				if ((this.mounted || id === "root") && id === this.getContainerId()) {
					this.props.onChange(newFormData);
					// Settimeout because the resource is undefined 404 if fetched right away.
					setTimeout(() => {
						if (!this.mounted) return;
						const {autoOpenMetadataModal = false} = getUiOptions(this.props.uiSchema);
						let shouldOpenMetadataModal = autoOpenMetadataModal;
						if (shouldOpenMetadataModal) {
							this.openModalFor(newFormData.length - mediaIds.length)();
						}
					}, 0);
					return;
				}

				pointer = this.props.formContext.services.ids.getJSONPointerFromLajiFormIdAndFormDataAndIdSchemaId(this.props.idSchema.$id, id);
				lajiFormInstance.onChange(updateSafelyWithJSONPointer(lajiFormInstance.getFormData(), newFormData, pointer));
			});

			this.props.formContext.services.submitHooks.add(this.props as any, saveAndOnChange);
		};

		getContainerId = () => {
			const {_parentLajiFormId = "root"} = this.props.formContext;
			return _parentLajiFormId;
		};

		async saveMedias(files: File[], exifDataPromise: Promise<ProcessedExifData>) {
			const containerId = this.getContainerId();
			let tmpMedias: number[] = [];

			const fail = (translationKey: string | string[], additionalInfo = "") => {
				const translation = (Array.isArray(translationKey) ? translationKey : [translationKey])
					.map((key: string) => this.props.formContext.translations[key])
					.join(". ");
				throw `${translation} ${additionalInfo}`;
			};

			try {
				const processedFiles = await this.processFiles(files);

				let invalidFile = (files.length <= 0);
				let fileTooLarge = false;
				let noValidData = true;

				if (!this._context.tmpMedias[containerId]) {
					this._context.tmpMedias[containerId] = {};
				}
				tmpMedias = processedFiles.map(f => {
					mediaUuid++;
					this._context.tmpMedias[containerId][mediaUuid] = f.dataURL;
					return mediaUuid;
				});
				this.mounted && this.setState({tmpMedias: [...(this.state.tmpMedias || []), ...tmpMedias]});

				const formData = files.reduce((body, file) => {
					if (!this.ALLOWED_FILE_TYPES.includes(file.type)) {
						invalidFile = true;
					} else if (file.size > this.MAX_FILE_SIZE) {
						fileTooLarge = true;
					} else {
						body.append("data", file);
						noValidData = false;
					}
					return body;
				}, new FormData());

				if (noValidData && invalidFile) {
					fail(this.getAllowedMediaFormatsTranslationKey(), this.getAllowedMediaFormatsAsString() + ".");
					return;
				} else if (noValidData && fileTooLarge) {
					fail("AllowedFileSize", this.getMaxFileSizeAsString() + ".");
					return;
				}

				const tmpMediaEntities = await this.apiClient.post(`/${this.ENDPOINT}` as any, undefined, formData as any) as any;
				const mediaMetadata = await this.getMetadataPromise(exifDataPromise);
				const mediaEntities = await Promise.all(tmpMediaEntities.map((item: any) => 
					this.apiClient.post(`/${this.ENDPOINT}/{id}` as any, { path: { id: item.id } }, mediaMetadata as any)
				));
				const ids = mediaEntities.map((item: any) => item ? item.id : undefined).filter(item => item !== undefined);

				tmpMedias.forEach(id => {
					delete this._context.tmpMedias[containerId][id];
				});
				this.mounted && this.setState({tmpMedias: this.state.tmpMedias.filter(id => !tmpMedias.includes(id))});
				return ids;
			} catch (e) {
				tmpMedias.forEach(id => {
					delete this._context.tmpMedias[containerId][id];
				});
				this.mounted && this.setState({tmpMedias: this.state.tmpMedias.filter(id => !tmpMedias.includes(id))});

				let errorMsg: string;
				if (typeof e === "string") {
					errorMsg = e;
				} else if (e instanceof LajiApiError && e.statusCode === 400) {
					errorMsg = this.props.formContext.translations.InvalidFile;
				} else {
					errorMsg = this.props.formContext.translations.RequestFailed;
				}

				throw errorMsg;
			}
		}

		addNameToDataURL = (dataURL: string, name: string) => {
			return dataURL.replace(";base64", `;name=${name};base64`);
		};

		processFiles = (files: File[]): Promise<ProcessedFile[]> => {
			return Promise.all([].map.call(files, this.processFile));
		};

		processFile = (file: File) => {
			const {name, size, type} = file;
			return new Promise<ProcessedFile>(resolve => {
				const reader = new window.FileReader();
				reader.onload = event => {
					resolve({
						dataURL: this.addNameToDataURL(event.target?.result as string, name),
						name,
						size,
						type
					});
				};
				reader.readAsDataURL(file);
			});
		};

		onMediaMetadataUpdate = async ({formData}: {formData: any}) => {
			this.props.formContext.services.blocker.push();
			try {
				await this.apiClient.put(`/${this.ENDPOINT}/{id}` as any, { path: { id: formData.id } }, formData);
				this.props.formContext.services.blocker.pop();
				const notify = () => this.props.formContext.notifier.success(this.props.formContext.translations.SaveSuccess as string);
				if (this.mounted) {
					this.setState({metadataModalOpen: false}, notify);
				} else {
					notify();
				}
			} catch (e) {
				this.props.formContext.services.blocker.pop();

				let metadataSaveError: string;
				if (e instanceof LajiApiError && e.statusCode === 400) {
					metadataSaveError = this.props.formContext.translations.InvalidMediaMetadata;
				} else {
					metadataSaveError = this.props.formContext.translations.SaveFail;
				}

				this.mounted && this.setState({metadataSaveError});
			}
		};

		getMetadataPromise = (exifDataPromise: Promise<ProcessedExifData>): Promise<MediaMetadataSchema> => {
			let mediaMetadata : Record<string, any> =
				this.props.formContext.mediaMetadata
				|| {intellectualRights: "MZ.intellectualRightsARR"};
			const MACode = this.props.formContext.uiSchemaContext.creator;

			const metadataPromise = ("capturerVerbatim" in mediaMetadata)
				? Promise.resolve({
					...mediaMetadata,
					capturerVerbatim: Array.isArray(mediaMetadata.capturerVerbatim) ? mediaMetadata.capturerVerbatim : [mediaMetadata.capturerVerbatim]
				})
				: MACode
					? this.apiClient.get("/person/{id}", { path: { id: MACode } }).then(({fullName = MACode}) => (
						{
							capturerVerbatim: Array.isArray(fullName) ? fullName : [fullName],
							...mediaMetadata,
							intellectualOwner: fullName
						}
					)).catch(() => Promise.resolve(mediaMetadata))
					: Promise.resolve(mediaMetadata);

			return Promise.all([exifDataPromise, metadataPromise]).then(([exifData, metadata]) => {
				return { ...exifData.defaultMediaMetadata, ...metadata };
			});
		};

		getMaxFileSizeAsString = () => {
			let maxSize = this.MAX_FILE_SIZE.toString().substring(0, this.MAX_FILE_SIZE.toString().length - 6);
			return maxSize + " " + `${this.props.formContext.translations.Mb}`;
		};

		getAllowedMediaFormatsTranslationKey = () => {
			return this.ALLOWED_FILE_TYPES.length === 1 ? "AllowedFileFormat" : "AllowedFileFormats";
		};

		getAllowedMediaFormatsAsString = () => {
			let formats = "";

			for (let i = 0; i < this.ALLOWED_FILE_TYPES.length; i++) {
				formats += this.ALLOWED_FILE_TYPES[i].split("/")[1];
				if (i < this.ALLOWED_FILE_TYPES.length - 2) {
					formats += ", ";
				} else if (i === this.ALLOWED_FILE_TYPES.length - 2) {
					formats += ` ${this.props.formContext.translations.and} `;
				}
			}

			return formats;
		};
	}
	return MediaArrayField;
}

interface ThumbnailProps {
	id?: string;
	apiClient: ApiClient;
	apiEndpoint?: string;
	dataURL?: string;
	loading?: boolean;
	downloadLink?: boolean;
}
interface ThumbnailState {
	url?: string;
	linkUrl?: string;
}

export class Thumbnail extends React.PureComponent<ThumbnailProps, ThumbnailState> {
	mounted: boolean;

	constructor(props: ThumbnailProps) {
		super(props);
		this.state = {};
		this.updateURL(props);
	}

	componentDidMount() {
		this.mounted = true;
	}

	componentWillUnmount() {
		this.mounted = false;
	}

	UNSAFE_componentWillReceiveProps(props: ThumbnailProps) {
		this.updateURL(props);
	}

	updateURL = async ({id, apiClient, apiEndpoint = "images"}: ThumbnailProps) => {
		if (!id) return;
		try {
			const response = await apiClient.get(`/${apiEndpoint}/{id}` as any, { path: { id } }) as any;
			if (!this.mounted) return;
			this.setState({url: response.squareThumbnailURL, linkUrl: response.originalURL});
		} catch (e) {
		}
	};

	render() {
		const url = this.state.url || this.props.dataURL;
		const linkUrl = this.state.linkUrl;
		const addLink = this.props.downloadLink && linkUrl;

		let img = url ? <img src={url} /> : null;
		img = addLink ? <a href={linkUrl} target="_blank" rel="noopener noreferrer" download>{img}</a> : img;

		return (!url || this.props.loading)
			?  <div className="media-loading">{img}<Spinner /></div>
			: img;
	}
}
